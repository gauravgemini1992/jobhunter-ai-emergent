// "The face is there, it's really small ... the question is shown down below, the avatar is not speaking or asking ...
// the thinking and all shows that it's an AI avatar ... the avatar should fit the full frame of the screen ... questions
// should not appear on the screen, they should be asked by the avatar, and the response time should be quick."
// -- regression tests, in a real browser.
//
// What was wrong: the live interviewer was a 288 px tile above a block of question text, with a "Thinking…" label, a
// "Mute Nova" button and an "AI interviewer" tooltip around it: a widget on a form, not a person on a call. The video
// interview is now a call (packages/ui/interview/AvatarCall.jsx): the interviewer fills the screen, the candidate's own
// picture is a small tile in a corner, the question is ASKED out loud and not written down, and nothing on the screen
// says "thinking" or what the interviewer is (the honest "AI-led interview" line is on the screen BEFORE the call).
// Since then: no "give me a moment" either. The seconds the server needs between an answer and the next question are not
// filled with words or a spinner: the interviewer says a short "mm-hm" the instant the answer goes out, the call shows a
// still pen and "Noting your answer", and then the next question comes (docs/interview-realism.md).
//
// These tests drive the real /interview page in VIDEO mode with a live interviewer. The picture service is replaced by a
// stand-in that draws a neutral silhouette into the <video> and records every piece of sound the page sends it
// (scripts/e2e/stubs/simli-client.js, wired in by the harness with E2E_FAKE_SIMLI=1); our own API is mocked with
// page.route, and the browser's speech recogniser and synthesiser are faked so a test decides what is "heard". They check:
//   - the picture fills the screen at laptop, big-screen and phone sizes; the candidate's own picture is small, in a corner
//   - no question text on the screen unless captions are on, the interviewer is muted, or the question could not be spoken
//   - no "thinking", "AI", "avatar" or button instructions anywhere on the call (text, labels, tooltips); a name and the
//     role "Interviewer" (never a made-up job title)
//   - the lines follow each other like speech: "mm-hm, thank you" the instant an answer is sent (a longer thanks for a long
//     answer, a kinder one for "I'm not sure": picked by the SHAPE of the answer, never its quality), then the question, in
//     order, paced at speaking speed in ~6000-byte pieces with a little lead; NOTHING is said in between (not even when the
//     reply is slow); an interruption drops the sound
//   - the end-of-turn timing is reported (numbers only) so the next question's delay can be read from the server log
//   - the quick end-of-turn pause (a live interviewer answers sooner than the plain voice interview does)
//   - captions, mute, "tap to hear", typing as a fallback, pause and end all work, and the page falls back to the normal
//     voice interview if the picture cannot connect
//   - the question is never lost: a long greeting is not cut off; pausing or muting in the middle of it, or the browser keeping
//     the sound off, means it is asked again when the candidate is back (and only then: a question that was heard to the end
//     is not asked twice)
//   - hanging up never strands anything: nothing to report just leaves; words half-said or half-typed (or an answer on its way)
//     ask first; an answer still being checked when the candidate leaves produces no late speech and no error
//   - Ctrl/Cmd+Enter and Enter send a typed answer exactly once; the call has no microphone switch (Pause is what stops it)
//
// What they cannot prove: how the REAL picture service renders a face, or how a real voice sounds. That can only be seen
// with a real session; the stand-in only proves the page does everything right around it.
//
// RUNNING THEM: like the other interview specs, only with sign-in available. `E2E_FAKE_SIMLI=1 bash
// scripts/e2e/stubbed-auth-harness.sh tests/e2e/interview-live-call.spec.js` builds a throwaway copy of the app with Clerk and
// the picture service replaced by stubs; the real app is never touched. Set E2E_SCREENSHOT_DIR to also save pictures.
import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'

const CAN_RUN = (!!process.env.CLERK_TESTING_TOKEN || process.env.E2E_AUTH_BYPASS === '1') && process.env.E2E_FAKE_SIMLI === '1'
const SKIP_WHY = 'Needs sign-in AND the picture-service stand-in: run it through scripts/e2e/stubbed-auth-harness.sh with E2E_FAKE_SIMLI=1.'
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR || ''

test.use({
  viewport: { width: 1366, height: 768 },
  launchOptions: {
    executablePath: '/opt/pw-browsers/chromium',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
})

const Q = [
  { id: 'q1', question: 'Q1: Walk me through the hardest production incident you owned.', is_follow_up: false },
  { id: 'q2', question: 'Q2: You mentioned a rollback. What exactly did you roll back, and why then?', is_follow_up: true },
  { id: 'q3', question: 'Q3: Tell me about a time you pushed back on a deadline.', is_follow_up: false },
]
const full = (q) => ({ ...q, competency_id: 'x', competency_label: 'X', interview_type: 'behavioral' })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const ANSWER = 'I rolled back the release and wrote the postmortem.'

// The marker byte each kind of line is filled with, so a test can tell from the pieces the page sent what was said and in
// which order. (Silence with a marker: nobody listens to it.)
// (There is no "bridge" line any more: the interviewer does not say "give me a moment". The mock refuses to make one.)
const TAG = { ack: 0x11, ackLong: 0x12, ackUnsure: 0x13, question0: 0x30, question1: 0x31, closing: 0x44 }
const NAME_OF_TAG = Object.fromEntries(Object.entries(TAG).map(([k, v]) => [v, k]))
// How long each line is, in ms (multiples of 20; the page hands sound over in pieces of at most 6000 bytes = 187.5 ms).
const LINE_MS = { ack: 700, ackLong: 800, ackUnsure: 900, question0: 1300, question1: 1100, closing: 1200 }
const pcm = (ms, tag) => Buffer.alloc(Math.round(ms * 32), tag).toString('base64')

// The server, in miniature: the interview, the picture session, and the interviewer's speech (in parts, each marked).
function makeServer({
  evalDelayMs = 0, count = Q.length, failQuestionSpeech = false, speechDelayMs = 60, lineMs = {},
  avatar = { available: true, provider: 'simli', character_id: 1, reason: 'ok' },
} = {}) {
  const LM = { ...LINE_MS, ...lineMs }   // (a test can make a line longer, to have time to act in the middle of it)
  const QS = Q.slice(0, count)
  const state = { idx: 0, evaluates: [], completes: 0, speech: [], sessions: 0, reports: [] }
  const session = () => ({
    id: 'sess-e2e-call', type: 'behavioral', difficulty: 'medium', target_role: 'Backend Engineer', target_company: null,
    questions: [], question_count_target: QS.length, mode: 'video',
    persona: { character: { id: 1, name: 'Amara O.' } },
    current_question: state.idx < QS.length ? full(QS[state.idx]) : null,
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
        state.evaluates.push({ ...body, at: Date.now() })
        if (evalDelayMs) await sleep(evalDelayMs)
        state.idx += 1
        const done = state.idx >= QS.length
        return route.fulfill({
          json: {
            ...evalBody(), is_complete: done, next_question: done ? null : full(QS[state.idx]),
            coverage: { total: QS.length, covered: state.idx, percent_covered: Math.round((state.idx / QS.length) * 100) },
            turn_state: { state: done ? 'complete' : 'asking', description: 'x' },
          },
        })
      }
      if (/\/api\/interview\/[^/]+\/complete$/.test(p)) {
        state.completes += 1
        return route.fulfill({ json: { readiness_score: 72, dimensions: {}, top_gaps: [], strengths: [], summary: 'ok', next_steps: [], estimated_practice_minutes: 20 } })
      }
      if (/\/api\/interview\/[^/]+\/video-presence$/.test(p)) return route.fulfill({ json: { ok: true } })
      if (/\/api\/interview\/[^/]+\/avatar\/session$/.test(p)) { state.sessions += 1; return route.fulfill({ json: { sessionToken: 'tok-e2e', iceServers: [] } }) }
      if (/\/api\/interview\/[^/]+\/avatar\/report$/.test(p)) { state.reports.push(JSON.parse(route.request().postData() || '{}')); return route.fulfill({ json: { ok: true } }) }
      if (/\/api\/interview\/[^/]+\/avatar\/speech$/.test(p)) {
        const body = JSON.parse(route.request().postData() || '{}')
        state.speech.push({ ...body, at: Date.now() })
        if (speechDelayMs) await sleep(speechDelayMs)
        const kind = body.kind || 'question'
        // The server no longer makes a "give me a moment" line (the real one refuses it too): if the page ever asks, this fails loudly.
        if (kind === 'bridge') return route.fulfill({ status: 400, json: { error: 'no such line', code: 'avatar-no-kind' } })
        if (kind === 'question' && failQuestionSpeech) return route.fulfill({ status: 503, json: { error: 'no voice today', code: 'avatar-unavailable' } })
        const part = Number.isInteger(body.part) ? body.part : 0
        // Three banks of the same short acknowledgement (the server picks the words; each has its own marker here).
        const key = kind === 'question' ? `question${Math.min(part, 1)}`
          : kind === 'ack' ? (body.ackKind === 'long' ? 'ackLong' : body.ackKind === 'unsure' ? 'ackUnsure' : 'ack')
            : kind
        const parts = kind === 'question' && !body.repeat ? 2 : 1
        if (kind === 'question' && body.repeat && part > 0) return route.fulfill({ status: 400, json: { error: 'no such part', code: 'avatar-no-part' } })
        return route.fulfill({
          json: { audioBase64: pcm(LM[key], TAG[key]), sampleRate: 16000, format: 'pcm16', channels: 1, durationMs: LM[key], kind, part, parts },
        })
      }
      if (/\/api\/interview\/[^/]+$/.test(p) && method === 'GET') return route.fulfill({ json: session() })
      return route.fulfill({ json: {} })
    })
  }
  return { state, install }
}

// What the browser provides, faked so a test controls it (same fakes as tests/e2e/interview-video-conversation.spec.js):
//   window.__say(text, final)  the recogniser "hears" something
//   window.__spoken            every text the PLAIN voice was asked to say (the live interviewer does not use it)
// and the picture-service stand-in's switches (window.__fakeSimliConfig, see scripts/e2e/stubs/simli-client.js).
async function prepare(page, { simli = {}, denyMic = false } = {}) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('nova.tour.dashboard-v3', 'done')
      localStorage.setItem('ncj_boot_completed_v1', '1')
      localStorage.setItem('ncj_cookie_consent_v1', JSON.stringify({ essential: true, analytics: false, marketing: false, at: new Date().toISOString() }))
    } catch { /* storage unavailable: nothing to prepare */ }
  })
  await page.addInitScript((cfg) => {
    window.__fakeSimliConfig = cfg.simli
    window.__recs = []
    window.__spoken = []
    const live = () => [...window.__recs].reverse().find((r) => r.running)
    class FakeRec {
      constructor() { this.continuous = false; this.interimResults = false; this.lang = 'en-US'; this.running = false; this.results = []; window.__recs.push(this) }
      start() {
        if (this.running) throw Object.assign(new Error('InvalidStateError'), { name: 'InvalidStateError' })
        this.running = true
        setTimeout(() => this.onstart && this.onstart(), 10)
      }
      stop() { if (!this.running) return; this.running = false; setTimeout(() => this.onend && this.onend(), 5) }
      abort() { this.stop() }
    }
    window.SpeechRecognition = FakeRec
    window.webkitSpeechRecognition = FakeRec
    window.__say = (text, final) => {
      const rec = live()
      if (!rec) return false
      const piece = final && rec.results.length ? ` ${text}` : text
      const r = [{ transcript: piece }]; r.isFinal = !!final
      if (final) rec.results.push(r)
      rec.onresult && rec.onresult({ resultIndex: final ? rec.results.length - 1 : rec.results.length, results: final ? rec.results : [...rec.results, r] })
      return true
    }
    let timers = []
    const fakeSynth = {
      speaking: false, pending: false, paused: false,
      getVoices: () => [{ voiceURI: 'fake', name: 'Fake Voice', lang: 'en-US', default: true }],
      speak(utt) {
        window.__spoken.push(String(utt.text))
        fakeSynth.speaking = true
        timers.push(setTimeout(() => utt.onstart && utt.onstart(), 5))
        timers.push(setTimeout(() => { fakeSynth.speaking = false; utt.onend && utt.onend() }, 400))
      },
      cancel() { timers.forEach(clearTimeout); timers = []; fakeSynth.speaking = false }, pause() {}, resume() {}, addEventListener() {}, removeEventListener() {},
    }
    Object.defineProperty(window, 'speechSynthesis', { value: fakeSynth, configurable: true, writable: true })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: function (t) { this.text = t }, configurable: true, writable: true })
    if (cfg.denyMic && navigator.mediaDevices) {
      const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = (c) => ((c && c.audio && !c.video)
        ? Promise.reject(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }))
        : orig(c))
    }
  }, { simli, denyMic })
}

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

async function shot(page, name) {
  if (!SHOT_DIR) return
  fs.mkdirSync(SHOT_DIR, { recursive: true })
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`) })
}

function watchErrors(page) {
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e && e.message ? e.message : e)))
  return errors
}

// Setup -> welcome (camera consent, the honest line) -> "I'm ready" -> countdown -> the call.
async function startCall(page, server, opts = {}) {
  await server.install(page)
  await prepare(page, opts)
  await page.goto('/interview', { waitUntil: 'domcontentloaded' })
  await chooseMode(page, 'Video')
  await page.getByRole('button', { name: /start video interview/i }).click()
  await page.getByRole('button', { name: /enable camera/i }).click()
  const ready = page.getByRole('button', { name: /i'm ready/i })
  await expect(ready).toBeVisible({ timeout: 15000 })
  if (opts.beforeReady) await opts.beforeReady()
  await ready.click()
  await expect(page.getByTestId('avatar-call'), 'the call takes over the screen').toBeVisible({ timeout: 30000 })
}

const runningRecs = (page) => page.evaluate(() => window.__recs.filter((r) => r.running).length)
async function waitForMic(page, timeout = 20000) {
  await expect.poll(() => runningRecs(page), { timeout, message: 'the microphone should open by itself after the interviewer has finished' }).toBeGreaterThan(0)
}
async function say(page, text, final = true) {
  const heard = await page.evaluate(([t, f]) => window.__say(t, f), [text, final])
  expect(heard, `a recogniser should be listening to hear: "${text}"`).toBe(true)
}
async function speakAnswer(page, text = ANSWER) {
  await say(page, text.split(' ').slice(0, 4).join(' '), false)
  await say(page, text, false)
  await say(page, text, true)
  return Date.now()
}

// What the page has sent to the picture service so far.
const fake = (page) => page.evaluate(() => {
  const r = window.__fakeSimli || { instances: [], pieces: [], clears: 0, stops: 0, starts: 0, speakingEvents: 0, silentEvents: 0 }
  return { pieces: r.pieces.map((p) => ({ at: p.at, wall: p.wall, ms: p.ms, tag: p.tag, bytes: p.bytes })), clears: r.clears, stops: r.stops, starts: r.starts, speakingEvents: r.speakingEvents, startedAt: r.startedAt || 0 }
})
// The pieces, grouped into the lines they belong to (consecutive pieces with the same marker).
function linesOf(pieces) {
  const out = []
  for (const p of pieces) {
    const last = out[out.length - 1]
    if (last && last.tag === p.tag) { last.ms += p.ms; last.n += 1; last.endWall = p.wall } else out.push({ tag: p.tag, name: NAME_OF_TAG[p.tag] || `0x${p.tag.toString(16)}`, ms: p.ms, n: 1, wall: p.wall, endWall: p.wall })
  }
  return out
}
const lineNames = (pieces) => linesOf(pieces).map((l) => l.name)

// Everything a person could read or hear described on the call: visible text, labels, tooltips, placeholders.
const wordsOnTheCall = (page) => page.getByTestId('avatar-call').evaluate((root) => {
  const out = [root.innerText || '']
  for (const el of root.querySelectorAll('[aria-label],[title],[placeholder],[alt]')) {
    for (const a of ['aria-label', 'title', 'placeholder', 'alt']) { const v = el.getAttribute(a); if (v) out.push(v) }
  }
  return out.join('\n')
})
const FORBIDDEN = /thinking|avatar|\bai\b|a\.i\.|artificial|robot|virtual|synthetic|\bbot\b|nova|record(?!ed\b|ing\b)|press|tap\b(?! to hear)/i

test.describe('the video interview is a call', () => {
  test.skip(!CAN_RUN, SKIP_WHY)
  test.describe.configure({ timeout: 120000 })

  test('the welcome screen says once, calmly, that the interviewer is an AI; the call itself then fills the screen with the interviewer and says no such thing', async ({ page }) => {
    const errors = watchErrors(page)
    const server = makeServer()
    await startCall(page, server, {
      beforeReady: async () => {
        await expect(page.getByTestId('ai-disclosure'), 'the honest line is on the screen before the interview starts').toBeVisible()
        await expect(page.getByTestId('ai-disclosure')).toHaveText('AI-led interview: your interviewer is an AI, so treat it like a real call.')
        await shot(page, 'call-0-welcome-with-honest-line')
      },
    })
    const vp = page.viewportSize()

    // The interviewer's picture fills the whole screen, and it is a wide picture that is really playing.
    const video = page.getByTestId('interviewer-video')
    await expect.poll(() => page.evaluate(() => { const v = document.querySelector('[data-testid="interviewer-video"]'); return !!v && v.videoWidth > v.videoHeight && !v.paused }), { timeout: 15000, message: 'a wide picture should be playing' }).toBe(true)
    const box = await video.boundingBox()
    expect(box.width, 'the picture is as wide as the screen').toBeGreaterThanOrEqual(vp.width - 2)
    expect(box.height, 'and as tall').toBeGreaterThanOrEqual(vp.height - 2)
    expect(await video.evaluate((v) => v.muted), 'the picture is muted: the sound comes through the audio element only (no echo)').toBe(true)

    // The candidate's own picture is a small tile in the top right corner, not a second main picture.
    const self = await page.getByTestId('self-view').boundingBox()
    expect(self.width, 'self-view is small').toBeLessThanOrEqual(vp.width * 0.2)
    expect(self.x + self.width, 'in the right-hand corner').toBeGreaterThan(vp.width * 0.8)
    expect(self.y, 'at the top').toBeLessThan(vp.height * 0.12)

    // The question is ASKED, not written down.
    await expect(page.getByText(Q[0].question), 'no question text on the screen').toHaveCount(0)
    await expect(page.getByTestId('question-caption')).toHaveCount(0)

    // Nothing on the call says what the interviewer is, that it is thinking, or names a control to press.
    const words = await wordsOnTheCall(page)
    expect(words, `nothing on the call may say this (text, labels, tooltips):\n${words}`).not.toMatch(FORBIDDEN)
    await expect(page.getByTestId('call-name')).toHaveText('Amara O.')

    // The call is the whole screen: the page behind cannot scroll, and the controls are inside the window.
    expect(await page.evaluate(() => document.body.style.overflow), 'nothing behind the call scrolls').toBe('hidden')
    const controls = await page.getByTestId('call-controls').boundingBox()
    expect(controls.y + controls.height, 'controls are inside the window').toBeLessThanOrEqual(vp.height)
    expect(controls.x).toBeGreaterThanOrEqual(0)
    expect(controls.x + controls.width).toBeLessThanOrEqual(vp.width)
    await expect(page.getByTestId('recording-indicator'), 'a small REC mark, as on any recorded call').toBeVisible()
    await waitForMic(page)
    await shot(page, 'call-1-your-turn-laptop')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scrolling').toBe(true)
    expect(errors, 'no uncaught page errors').toEqual([])
  })

  test('keyboard focus stays inside the call (Tab never reaches the page behind it)', async ({ page }) => {
    const server = makeServer()
    await startCall(page, server)
    await waitForMic(page)
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press('Tab')
      const inside = await page.evaluate(() => { const a = document.activeElement; const root = document.querySelector('[data-testid="avatar-call"]'); return !!a && !!root && root.contains(a) })
      expect(inside, `after Tab number ${i + 1} focus must still be inside the call`).toBe(true)
    }
    for (let i = 0; i < 40; i += 1) {
      await page.keyboard.press('Shift+Tab')
      const inside = await page.evaluate(() => { const a = document.activeElement; const root = document.querySelector('[data-testid="avatar-call"]'); return !!a && !!root && root.contains(a) })
      expect(inside, `after Shift+Tab number ${i + 1} focus must still be inside the call`).toBe(true)
    }
  })

  test('the interviewer asks the first question out loud, in order, paced like speech; the microphone opens only afterwards', async ({ page }) => {
    const server = makeServer()
    await startCall(page, server)
    // While the picture is coming up and the interviewer is talking, the microphone stays closed.
    await expect(page.getByTestId('interviewer-stage')).toHaveAttribute('data-speaking', 'true', { timeout: 15000 })
    expect(await runningRecs(page), 'the microphone stays closed while the interviewer talks').toBe(0)
    await shot(page, 'call-2-interviewer-asking')
    await waitForMic(page)
    const { pieces, starts } = await fake(page)
    expect(starts, 'one connection').toBe(1)
    expect(lineNames(pieces), 'the question is said in its two parts, in order').toEqual(['question0', 'question1'])
    // Simli's own advice: pieces of about 6000 bytes (not fifty tiny messages a second), always whole 16-bit samples.
    expect(pieces.every((p) => p.bytes <= 6000 && p.bytes % 2 === 0), 'sound is handed over in pieces of at most 6000 bytes, whole samples only').toBe(true)
    expect(pieces.some((p) => p.bytes === 6000), 'and the pieces are the full 6000 bytes, not tiny ones').toBe(true)
    // Paced at speaking speed, a little AHEAD of the clock (a quarter of a second of lead): the whole question is 2.4 s of sound, so
    // the last piece goes out about 2.4 s - 0.25 s - its own length after the first -- not in one lump, and not slower than the speech.
    const span = pieces[pieces.length - 1].wall - pieces[0].wall
    expect(span, 'handed over at speaking pace, not in one lump').toBeGreaterThan(1500)
    expect(span, 'and not slower than the speech').toBeLessThan(2600)
    test.info().annotations.push({ type: 'first-question-handover', description: JSON.stringify({ span_ms: Math.round(span), pieces: pieces.length, first_three_ms: Math.round(pieces[2].wall - pieces[0].wall) }) })
    // The lead: the first pieces go out at once (a late timer never leaves the picture service without sound to lip-sync to). With
    // a lead of a quarter of a second and pieces of 187.5 ms that is two pieces; the third follows about 125 ms later.
    expect(pieces[1].wall - pieces[0].wall, 'the first two pieces (the lead) are handed over straight away').toBeLessThan(100)
    expect(pieces[2].wall - pieces[0].wall, 'and the third follows at speaking pace, not in the same lump').toBeGreaterThan(60)
    // The page asked our server for the question by its id.
    const asked = server.state.speech.filter((s) => (s.kind || 'question') === 'question' && s.part === 0)
    expect(asked[0]?.qid, 'the request names the question it is for').toBe('q1')
    // It is now the candidate's turn: nothing is written on the screen about it.
    await expect(page.getByTestId('call-status')).toHaveAttribute('data-phase', 'your_turn')
    await expect(page.getByTestId('call-status')).toHaveAttribute('data-visible', 'false')
  })

  test('the picture service speaks up before its first picture, as the real one does: the interviewer still greets and asks the first question, and the microphone waits for all of it', async ({ page }) => {
    // "The interviewer never asks the first question at all, they don't introduce themselves, they just sit and watch us." The real
    // picture service announces itself ("silent") over its control channel a moment BEFORE the first picture is drawn. The page took
    // that for "the interviewer is here", asked for the greeting while no sound could be sent yet, the request was dropped, and the
    // microphone opened by itself 3.5 seconds later on the fallback for an interviewer that never speaks.
    const errors = watchErrors(page)
    const server = makeServer()
    const startedAt = Date.now()
    await startCall(page, server, { simli: { startDelayMs: 1200, announceBeforeStart: true } })
    // Nothing is asked of the interviewer, or said, before the picture is up...
    expect((await fake(page)).pieces.length, 'nothing is said to a face that is not on the screen yet').toBe(0)
    // ...and then the greeting and the first question are spoken, out loud, in order.
    const stage = page.getByTestId('interviewer-stage')
    await expect(stage, 'the interviewer starts to speak once the picture is up').toHaveAttribute('data-speaking', 'true', { timeout: 15000 })
    const spokeAt = Date.now()
    expect(await runningRecs(page), 'the microphone stays closed while the interviewer talks').toBe(0)
    await waitForMic(page)
    const micAt = Date.now()
    const { pieces, starts, startedAt: pictureUpAt } = await fake(page)
    expect(starts, 'one connection').toBe(1)
    expect(lineNames(pieces), 'the first thing the interviewer says is the question (with the greeting), in its two parts, in order').toEqual(['question0', 'question1'])
    // The interviewer is on the screen for a beat before the hello (700 ms), not greeting at the very instant the picture appears, and
    // the hello is not left waiting either.
    expect(pictureUpAt, 'the stand-in noted when its first picture came up').toBeGreaterThan(0)
    expect(pieces[0].at - pictureUpAt, 'the greeting follows the first picture by a beat').toBeGreaterThan(650)
    expect(pieces[0].at - pictureUpAt, 'and no more than a beat and the time to fetch it').toBeLessThan(2500)
    const asked = server.state.speech.filter((s) => (s.kind || 'question') === 'question' && s.part === 0)
    expect(asked[0]?.qid, 'it was asked for by the question\'s id').toBe('q1')
    expect(server.state.speech.some((s) => s.kind === 'ack'), 'no "mm-hm" before anyone has answered').toBe(false)
    expect(micAt - spokeAt, 'the microphone opened after the interviewer had said all of it (2.4 s of sound), not on the fallback timer').toBeGreaterThan(2000)
    await expect(page.getByTestId('call-notice'), 'nothing went wrong, so nothing is said about it').toHaveCount(0)
    await expect(page.getByTestId('tap-to-hear')).toHaveCount(0)
    // The numbers the page sends for the server's log say what happened: the service spoke up early, and the first thing said was the question.
    await expect.poll(() => server.state.reports.find((r) => r.stage === 'health')?.health?.first_kind, { timeout: 10000, message: 'the health report names what was said first' }).toBe('question')
    const health = server.state.reports.find((r) => r.stage === 'health').health
    expect(health.early_events, 'and how often the service spoke up before its picture').toBe(3)
    expect(errors, 'no uncaught page errors').toEqual([])
    test.info().annotations.push({ type: 'opening', description: JSON.stringify({ call_to_first_sound_ms: spokeAt - startedAt, first_sound_to_mic_ms: micAt - spokeAt }) })
  })

  test('a quick answer: sent after the quick pause, "mm-hm" at once, then the next question with no dead air; nothing written about it', async ({ page }) => {
    test.setTimeout(150000)
    const errors = watchErrors(page)
    const server = makeServer({ evalDelayMs: 1500 })
    await startCall(page, server)
    await waitForMic(page)
    const before = (await fake(page)).pieces.length

    const spokeAt = await speakAnswer(page)
    await expect.poll(() => server.state.evaluates.length, { timeout: 10000, message: 'the answer should be sent by itself after a pause' }).toBe(1)
    const sentAfter = server.state.evaluates[0].at - spokeAt
    expect(sentAfter, `a live interviewer replies after ~1.7 s of quiet, not the 2.3 s of the plain voice interview (was ${sentAfter} ms)`).toBeLessThan(2250)
    expect(sentAfter, 'but never instantly: a pause shorter than a breath must not cut a person off').toBeGreaterThan(1500)
    expect(server.state.evaluates[0].answer, 'what was said is what is sent').toBe(ANSWER)

    // The acknowledgement is said at once: within half a second of the answer going out, and before the question exists.
    await expect.poll(async () => lineNames((await fake(page)).pieces.slice(before)).includes('ack'), { timeout: 5000 }).toBe(true)
    const firstAck = linesOf((await fake(page)).pieces.slice(before)).find((l) => l.name === 'ack')
    expect(firstAck.wall - server.state.evaluates[0].at, 'the acknowledgement starts right away').toBeLessThan(900)

    // Then the next question follows, in order, with no overlap and a short natural gap only.
    await expect.poll(async () => lineNames((await fake(page)).pieces.slice(before)).length, { timeout: 15000 }).toBeGreaterThanOrEqual(3)
    const lines = linesOf((await fake(page)).pieces.slice(before))
    expect(lines.map((l) => l.name), 'mm-hm first, then the question in its parts').toEqual(['ack', 'question0', 'question1'])
    expect(lines[0].ms, 'the acknowledgement is said whole (0.7 s), not cut short by the question').toBe(LINE_MS.ack)
    const gapMs = lines[1].wall - (lines[0].wall + lines[0].ms)
    expect(gapMs, 'the question does not talk over the acknowledgement').toBeGreaterThan(-250)
    // The question cannot start before the server has it (1.5 s here); once it has, the page starts it within half a second.
    expect(lines[1].wall - (server.state.evaluates[0].at + 1500), 'the question starts right after the reply arrives').toBeLessThan(600)
    // Nothing is said in between, whatever the reply time: the page never asks for a "give me a moment" line.
    expect(server.state.speech.filter((s) => s.kind === 'bridge'), 'no "give me a moment" line is ever asked for').toHaveLength(0)
    // Nothing on the screen says it is thinking or asks anyone to wait.
    expect(await wordsOnTheCall(page)).not.toMatch(FORBIDDEN)
    await expect(page.getByText(/thinking|reading your answer|one moment|give me a moment|please wait|hold on/i), 'no waiting words anywhere').toHaveCount(0)
    // The plain acknowledgement was asked for ahead of time (while the answer was being spoken) and by its shape: this answer is
    // neither long nor unsure, so it is the plain one, and it was asked for once.
    const acks = server.state.speech.filter((s) => s.kind === 'ack')
    expect(acks.length, 'the acknowledgement is fetched once and reused').toBe(1)
    expect(acks[0].ackKind ?? 'default', 'a plain answer gets the plain acknowledgement').toBe('default')
    await waitForMic(page)
    await expect(page.getByTestId('call-progress')).toHaveText('Question 2 of 3')
    // The timing of the turn is reported when the next question begins: numbers only, never a word of the answer.
    await expect.poll(() => server.state.reports.filter((r) => r.stage === 'turn').length, { timeout: 5000, message: 'one turn report per turn' }).toBe(1)
    const turn = server.state.reports.find((r) => r.stage === 'turn').turn
    test.info().annotations.push({ type: 'turn-report', description: JSON.stringify(turn) })   // (read by whoever measures: numbers only)
    expect(Object.keys(turn).sort(), 'only timing fields and short labels').toEqual(['ack', 'ack_ms', 'answer_words', 'end', 'eot_ms', 'fetch_ms', 'question_ms', 'total_ms'])
    expect(turn.answer_words, 'the answer is counted, not kept').toBe(9)
    expect(turn.ack, 'which acknowledgement was said').toBe('default')
    expect(turn.eot_ms, 'the silence waited before sending').toBeGreaterThan(1400)
    expect(turn.eot_ms).toBeLessThan(2300)
    expect(turn.ack_ms, 'the acknowledgement began right after the answer went out').toBeLessThan(1000)
    expect(turn.fetch_ms, 'the server took the 1.5 s it was given').toBeGreaterThanOrEqual(1400)
    expect(turn.question_ms, 'the next question began after the reply, with its sound prepared').toBeGreaterThan(turn.fetch_ms)
    expect(turn.question_ms).toBeLessThan(4500)
    expect(turn.total_ms, 'and from the candidate\'s last word: the silence waited plus the turn').toBe(turn.eot_ms + turn.question_ms)
    expect(JSON.stringify(turn), 'no part of what was said is in the report').not.toMatch(/rolled|release|postmortem/i)
    expect(errors, 'no uncaught page errors').toEqual([])
  })

  test('a slow reply: nothing is said while the next question is made, the call shows a still "Noting your answer", never "give me a moment"', async ({ page }) => {
    test.setTimeout(150000)
    const server = makeServer({ evalDelayMs: 7000 })
    await startCall(page, server)
    await waitForMic(page)
    const before = (await fake(page)).pieces.length
    await speakAnswer(page)
    await expect.poll(() => server.state.evaluates.length, { timeout: 10000 }).toBe(1)
    const sentAt = server.state.evaluates[0].at

    // While the answer is being noted: a pen and three words, no spinner, no request to wait.
    const status = page.getByTestId('call-status')
    await expect(status, 'the status moment is "noting"').toHaveAttribute('data-phase', 'thinking', { timeout: 5000 })
    await expect(status).toHaveAttribute('data-visible', 'true')
    await expect(page.getByTestId('call-status-label')).toHaveText('Noting your answer')
    await expect(page.getByTestId('avatar-call').locator('.animate-spin'), 'no spinner under the face').toHaveCount(0)
    const words = await wordsOnTheCall(page)
    expect(words, `nothing on the call may say this:\n${words}`).not.toMatch(FORBIDDEN)
    expect(words, 'and nothing asks for patience').not.toMatch(/\bwait|moment|hold on|let me think|please|thinking/i)
    await shot(page, 'call-3-noting-your-answer')

    await expect.poll(async () => lineNames((await fake(page)).pieces.slice(before)).length, { timeout: 30000, message: 'the acknowledgement and then the question should be said' }).toBeGreaterThanOrEqual(3)
    const lines = linesOf((await fake(page)).pieces.slice(before))
    expect(lines.map((l) => l.name), 'mm-hm, then the question: nothing in between, however long the reply took').toEqual(['ack', 'question0', 'question1'])
    expect(server.state.speech.filter((s) => s.kind === 'bridge'), 'no "give me a moment" line is asked for').toHaveLength(0)
    expect(lines[1].wall - sentAt, 'the question comes only once the reply is back (7 s)').toBeGreaterThan(6800)
    // The seconds the server needs are quiet: after the last piece of "mm-hm" nothing at all is sent until the question itself.
    expect(lines[1].wall - lines[0].endWall, 'about six seconds of nothing between the acknowledgement and the question: no filler').toBeGreaterThan(5000)
    await expect(page.getByTestId('call-status'), 'and the note is gone once the question starts').not.toHaveAttribute('data-phase', 'thinking')
    await waitForMic(page)
  })

  test('the acknowledgement follows the SHAPE of the answer, never how good it was: a long answer, "I\'m not sure", an ordinary one', async ({ page }) => {
    test.setTimeout(150000)
    const server = makeServer({ evalDelayMs: 600, count: 3 })
    await startCall(page, server)

    // 1. A long answer (45 words or more, ending in a full stop) gets the longer thanks.
    await waitForMic(page)
    let before = (await fake(page)).pieces.length
    const long = 'I rolled back the release as soon as the error rate crossed the line we had agreed on, then I paged the database owner, and we found a migration that held a lock far longer than it had in staging, so we reverted it, replayed the queued writes in order, wrote the timeline while it was fresh, and the next week I added a canary step and a lock timeout to the deploy checklist.'
    expect(long.split(' ').length, 'the test answer really is long').toBeGreaterThanOrEqual(45)
    await speakAnswer(page, long)
    await expect.poll(() => server.state.evaluates.length, { timeout: 10000 }).toBe(1)
    await expect.poll(async () => lineNames((await fake(page)).pieces.slice(before)).length, { timeout: 15000 }).toBeGreaterThanOrEqual(3)
    expect(lineNames((await fake(page)).pieces.slice(before)), 'the long answer is thanked with the long line').toEqual(['ackLong', 'question0', 'question1'])
    expect(server.state.speech.filter((s) => s.kind === 'ack').map((s) => s.ackKind ?? 'default'), 'the long line was asked for by its shape').toContain('long')

    // 2. "I'm not sure" gets the kind one.
    await waitForMic(page)
    before = (await fake(page)).pieces.length
    await speakAnswer(page, "I'm not sure, I have not dealt with that before.")
    await expect.poll(() => server.state.evaluates.length, { timeout: 10000 }).toBe(2)
    await expect.poll(async () => lineNames((await fake(page)).pieces.slice(before)).length, { timeout: 15000 }).toBeGreaterThanOrEqual(3)
    expect(lineNames((await fake(page)).pieces.slice(before)), 'an unsure answer is met kindly').toEqual(['ackUnsure', 'question0', 'question1'])

    // Whatever was said, the interviewer never asked for a "give me a moment", and none of the lines is a verdict on the answer
    // (the server holds the words; the page only names one of three banks).
    expect(server.state.speech.every((s) => s.kind !== 'bridge')).toBe(true)
    expect(new Set(server.state.speech.filter((s) => s.kind === 'ack').map((s) => s.ackKind ?? 'default')), 'only the three fixed banks are ever named').toEqual(new Set(['default', 'long', 'unsure']))
    for (const s of server.state.speech) expect(Object.keys(s).sort().join(), 'a request carries no answer text').not.toMatch(/answer|text|transcript/)
  })

  test('the call shows a name and a plain role, no invented job title and nothing about what is behind the picture', async ({ page }) => {
    const server = makeServer()
    await startCall(page, server)
    await expect(page.getByTestId('call-name')).toHaveText('Amara O.')
    await expect(page.getByTestId('call-role')).toHaveText('Interviewer')
    const words = await wordsOnTheCall(page)
    expect(words, 'no invented title').not.toMatch(/senior|recruiter|manager|director|head of|hiring/i)
    expect(words, `nothing on the call may say this:\n${words}`).not.toMatch(FORBIDDEN)
  })

  test('interrupting: asking to hear the question again cuts the sound off at once and asks it again, by its id', async ({ page }) => {
    const server = makeServer()
    await startCall(page, server)
    await expect(page.getByTestId('interviewer-stage')).toHaveAttribute('data-speaking', 'true', { timeout: 15000 })
    const clearsBefore = (await fake(page)).clears
    await page.getByTestId('repeat-question').click()
    await expect.poll(async () => (await fake(page)).clears, { timeout: 5000, message: 'the sound not yet played is dropped' }).toBeGreaterThan(clearsBefore)
    await expect.poll(() => server.state.speech.some((s) => s.repeat === true), { timeout: 5000, message: 'the question is asked for again, as a repeat' }).toBe(true)
    const repeat = server.state.speech.find((s) => s.repeat === true)
    expect(repeat.qid).toBe('q1')
    await waitForMic(page)
    expect((await fake(page)).clears, 'the microphone never opened over the interviewer').toBeGreaterThan(0)
  })

  test('captions: the question stays off the screen until the candidate turns captions on; the choice is remembered', async ({ page }) => {
    const server = makeServer()
    await startCall(page, server)
    await waitForMic(page)
    await expect(page.getByTestId('question-caption')).toHaveCount(0)
    const toggle = page.getByTestId('captions-toggle')
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('question-caption')).toHaveText(Q[0].question)
    await shot(page, 'call-3-captions-on')
    expect(await page.evaluate(() => localStorage.getItem('ncj_interview_captions_v1')), 'remembered in this browser').toBe('1')
    await toggle.click()
    await expect(page.getByTestId('question-caption')).toHaveCount(0)
    expect(await page.evaluate(() => localStorage.getItem('ncj_interview_captions_v1'))).toBe('0')
  })

  test('muting the interviewer stops the sound and puts the question on the screen; the next question is not spoken while muted', async ({ page }) => {
    test.setTimeout(150000)
    const server = makeServer({ evalDelayMs: 600 })
    await startCall(page, server)
    await expect(page.getByTestId('interviewer-stage')).toHaveAttribute('data-speaking', 'true', { timeout: 15000 })
    const clearsBefore = (await fake(page)).clears
    await page.getByTestId('mute-interviewer').click()
    await expect(page.getByTestId('mute-interviewer')).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(async () => (await fake(page)).clears, { timeout: 5000, message: 'muting cuts off what is being said' }).toBeGreaterThan(clearsBefore)
    await expect(page.getByTestId('question-caption'), 'with the interviewer muted, the question has to be readable').toHaveText(Q[0].question)
    await waitForMic(page)
    const spokeAt = await speakAnswer(page)
    expect(spokeAt).toBeGreaterThan(0)
    await expect.poll(() => server.state.evaluates.length, { timeout: 10000 }).toBe(1)
    await expect(page.getByTestId('question-caption')).toHaveText(Q[1].question, { timeout: 15000 })
    await page.waitForTimeout(2500)
    const lines = lineNames((await fake(page)).pieces)
    expect(lines.includes('ack'), 'no "mm-hm" while muted').toBe(false)
    expect(lines.filter((n) => n === 'question0').length, 'and the second question is not spoken while muted').toBeLessThanOrEqual(1)

    // Unmuting brings the voice back: the question that was only written is now asked out loud, once (not twice), and the
    // written copy goes away.
    const askedSoFar = server.state.speech.filter((s) => (s.kind || 'question') === 'question' && s.qid === 'q2' && s.part === 0).length
    const markUnmute = (await fake(page)).pieces.length
    await page.getByTestId('mute-interviewer').click()
    await expect(page.getByTestId('mute-interviewer')).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(async () => lineNames((await fake(page)).pieces.slice(markUnmute)).length, { timeout: 15000, message: 'the question is asked out loud once the interviewer is unmuted' }).toBeGreaterThanOrEqual(2)
    await page.waitForTimeout(2500)
    expect(lineNames((await fake(page)).pieces.slice(markUnmute)), 'asked once, in its two parts, not twice').toEqual(['question0', 'question1'])
    expect(server.state.speech.filter((s) => (s.kind || 'question') === 'question' && s.qid === 'q2' && s.part === 0).length - askedSoFar, 'one request for it').toBe(1)
    await expect(page.getByTestId('question-caption'), 'heard out loud again, so no written copy').toHaveCount(0)
  })

  test('muting the interviewer in the middle of the question and unmuting: it is asked again from the start, Repeat waits while muted, and the microphone stays closed while it is asked', async ({ page }) => {
    test.setTimeout(150000)
    // (A 16-second question, here and in the pause test below: with 6 seconds, the poll that waits for "more than 25 pieces" checks only
    // once a second after its first few tries and could be late enough to cut in after the last word had already gone out, when
    // there is nothing to cut off and nothing to say again. The pause test failed about one run in five that way, on the code before
    // the greeting fix as well as after it.)
    const server = makeServer({ lineMs: { question0: 8000, question1: 8000 } })
    await startCall(page, server)
    await expect(page.getByTestId('interviewer-stage')).toHaveAttribute('data-speaking', 'true', { timeout: 15000 })
    await expect.poll(async () => (await fake(page)).pieces.length, { timeout: 10000, message: 'the interviewer has started on the question' }).toBeGreaterThan(25)
    const clearsBefore = (await fake(page)).clears
    const askedFirst = () => server.state.speech.filter((s) => (s.kind || 'question') === 'question' && s.qid === 'q1' && s.part === 0).length
    await page.getByTestId('mute-interviewer').click()
    await expect.poll(async () => (await fake(page)).clears, { timeout: 5000, message: 'muting cuts the sound off at once' }).toBeGreaterThan(clearsBefore)
    await expect(page.getByTestId('question-caption'), 'the question was not heard to the end, so it is written down').toHaveText(Q[0].question)
    await expect(page.getByTestId('repeat-question'), 'a muted interviewer cannot be asked to say it again').toBeDisabled()
    const mark = (await fake(page)).pieces.length
    const askedBefore = askedFirst()

    await page.getByTestId('mute-interviewer').click()
    await expect(page.getByTestId('mute-interviewer')).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(askedFirst, { timeout: 8000, message: 'the question is asked for again' }).toBe(askedBefore + 1)
    await expect(page.getByTestId('question-caption'), 'with the interviewer speaking again the written question goes away').toHaveCount(0)
    await expect(page.getByTestId('repeat-question')).toBeEnabled()
    await expect(page.getByTestId('interviewer-stage')).toHaveAttribute('data-speaking', 'true', { timeout: 8000 })
    expect(await runningRecs(page), 'the microphone is not listening while the interviewer talks').toBe(0)
    await waitForMic(page, 30000)
    const after = (await fake(page)).pieces.slice(mark)
    expect(lineNames(after), 'said again in its two parts').toEqual(['question0', 'question1'])
    expect(after.reduce((sum, p) => sum + p.ms, 0), 'and said in full this time').toBe(16000)
  })

  test('a question that could not be spoken is shown as text, so the candidate is never left without it', async ({ page }) => {
    const server = makeServer({ failQuestionSpeech: true })
    await startCall(page, server)
    await expect(page.getByTestId('question-caption'), 'the question appears on the screen when it cannot be spoken').toHaveText(Q[0].question, { timeout: 20000 })
    await expect(page.getByTestId('captions-toggle')).toHaveAttribute('aria-pressed', 'false')
    await shot(page, 'call-4-question-could-not-be-spoken')
    await waitForMic(page)
  })

  test('if the browser refuses the interviewer\'s sound, the question is written down and a plain "Tap to hear" button appears; tapping it asks the question again, out loud', async ({ page }) => {
    const server = makeServer()
    await startCall(page, server, { simli: { blockAudio: true } })
    const tap = page.getByTestId('tap-to-hear')
    await expect(tap).toBeVisible({ timeout: 15000 })
    await expect(tap).toHaveText(/tap to hear your interviewer/i)
    await expect(page.getByTestId('question-caption'), 'while the sound is blocked the candidate must still be able to read the question').toHaveText(Q[0].question)
    await shot(page, 'call-5-tap-to-hear')
    // The question was said into silence (the page cannot know that in time to stop); wait for that to finish, then allow sound.
    await expect.poll(async () => lineNames((await fake(page)).pieces), { timeout: 15000 }).toEqual(['question0', 'question1'])
    await page.waitForTimeout(1500)
    const mark = (await fake(page)).pieces.length
    const asked = () => server.state.speech.filter((s) => (s.kind || 'question') === 'question' && s.qid === 'q1' && s.part === 0).length
    const askedBefore = asked()
    await page.evaluate(() => { window.__fakeSimliConfig.blockAudio = false })
    await tap.click()
    await expect(tap).toHaveCount(0)
    await expect.poll(asked, { timeout: 8000, message: 'the question is asked for again' }).toBe(askedBefore + 1)
    await expect.poll(async () => lineNames((await fake(page)).pieces.slice(mark)), { timeout: 15000, message: 'and said again, out loud' }).toEqual(['question0', 'question1'])
    await expect(page.getByTestId('question-caption'), 'heard now, so no written copy').toHaveCount(0)
    await waitForMic(page, 30000)
  })

  test('typing instead: a box with a Submit button, the answer is sent, "Noting your answer" is the only thing shown while it goes', async ({ page }) => {
    test.setTimeout(150000)
    const server = makeServer({ evalDelayMs: 1500 })
    await startCall(page, server)
    await waitForMic(page)
    await page.getByTestId('type-toggle').click()
    const box = page.getByRole('textbox', { name: 'Your answer' })
    await expect(box).toBeVisible()
    await expect(page.getByTestId('call-status-label')).toHaveText(/type|typing/i)
    await expect.poll(() => runningRecs(page), { message: 'the microphone is closed while typing' }).toBe(0)
    await shot(page, 'call-6-typing')
    await box.fill('I rolled back the release at 2am and wrote the postmortem.')
    await page.getByTestId('submit-answer').click()
    await expect.poll(() => server.state.evaluates.length, { timeout: 10000 }).toBe(1)
    expect(server.state.evaluates[0].answer).toBe('I rolled back the release at 2am and wrote the postmortem.')
    await expect(page.getByTestId('call-status-label')).toHaveText('Noting your answer')
    await expect(page.getByTestId('call-status')).toHaveAttribute('data-visible', 'true')
    expect(await wordsOnTheCall(page)).not.toMatch(/thinking/i)
    await expect(page.getByTestId('call-progress')).toHaveText('Question 2 of 3', { timeout: 15000 })
  })

  test('hanging up before answering anything just leaves: the call closes, the camera and microphone are released, and the set-up screen is back', async ({ page }) => {
    const errors = watchErrors(page)
    const server = makeServer()
    await startCall(page, server)
    await waitForMic(page)
    await page.getByTestId('end-interview').click()
    await expect(page.getByTestId('end-confirm'), 'nothing to lose, so it does not ask').toHaveCount(0)
    await expect(page.getByTestId('avatar-call'), 'the call is gone').toHaveCount(0, { timeout: 10000 })
    await expect(page.getByRole('button', { name: 'Interview mode: Video' }), 'the candidate is back where the interview is set up').toBeVisible({ timeout: 10000 })
    await expect(page.getByText(/answer at least one question/i), 'no scolding for leaving').toHaveCount(0)
    expect(await runningRecs(page), 'the microphone is closed').toBe(0)
    expect((await fake(page)).stops, 'the picture connection is closed').toBeGreaterThan(0)
    expect(server.state.completes, 'no report is built from nothing').toBe(0)
    expect(await page.evaluate(() => document.body.style.overflow), 'and the page scrolls again').not.toBe('hidden')
    expect(errors, 'no uncaught page errors').toEqual([])
  })

  test('pause, resume and end: a pause screen, the microphone comes back, and ending asks once', async ({ page }) => {
    test.setTimeout(150000)
    const server = makeServer({ evalDelayMs: 300 })
    await startCall(page, server)
    await waitForMic(page)
    // (Nothing answered yet: hanging up cannot lose anything, so it does not ask; that is the next test.)
    const askedFirst = () => server.state.speech.filter((s) => (s.kind || 'question') === 'question' && s.qid === 'q1' && s.part === 0).length
    const piecesBeforePause = (await fake(page)).pieces.length
    expect(askedFirst(), 'the first question has been asked for once').toBe(1)
    await page.getByTestId('pause-interview').click()
    await expect(page.getByTestId('paused-overlay')).toBeVisible()
    await expect(page.getByTestId('call-status')).toHaveAttribute('data-phase', 'paused')
    await expect.poll(() => runningRecs(page), { message: 'the microphone is closed while paused' }).toBe(0)
    await shot(page, 'call-7-paused')
    await page.getByTestId('resume-interview').click()
    await expect(page.getByTestId('paused-overlay')).toHaveCount(0)
    await waitForMic(page)
    await page.waitForTimeout(1000)
    expect(askedFirst(), 'it was heard to the end before the pause, so resuming does not ask it again').toBe(1)
    expect((await fake(page)).pieces.length, 'and nothing more was said').toBe(piecesBeforePause)

    // One answer given: now ending is asked once.
    await speakAnswer(page)
    await expect(page.getByTestId('call-progress')).toHaveText('Question 2 of 3', { timeout: 20000 })
    await waitForMic(page, 30000)
    await page.getByTestId('end-interview').click()
    await expect(page.getByTestId('end-confirm')).toBeVisible()
    await shot(page, 'call-8-end-confirm')
    await page.getByTestId('end-confirm-no').click()
    await expect(page.getByTestId('end-confirm')).toHaveCount(0)
    await page.getByTestId('end-interview').click()
    await page.getByTestId('end-confirm-yes').click()
    await expect.poll(() => server.state.completes, { timeout: 15000 }).toBe(1)
    await expect(page.getByText('Interview Readiness')).toBeVisible({ timeout: 20000 })
    await expect(page.getByTestId('avatar-call'), 'the call is gone when the report is shown').toHaveCount(0)
    expect(await page.evaluate(() => document.body.style.overflow), 'and the page scrolls again').not.toBe('hidden')
  })

  test('a long greeting and first question is said all the way to the end: nothing cuts it off, and the microphone waits for it', async ({ page }) => {
    test.setTimeout(180000)
    const errors = watchErrors(page)
    // 38 seconds of speech in two parts: far longer than any timer meant for a short question.
    const server = makeServer({ lineMs: { question0: 22000, question1: 16000 } })
    await startCall(page, server)
    const stage = page.getByTestId('interviewer-stage')
    await expect(stage).toHaveAttribute('data-speaking', 'true', { timeout: 15000 })
    const startedAt = Date.now()
    while (Date.now() - startedAt < 34000) {
      await page.waitForTimeout(3000)
      expect(await runningRecs(page), 'the microphone stays closed while the interviewer is still talking').toBe(0)
      expect((await fake(page)).clears, 'and nothing is cut off').toBe(0)
      await expect(stage).toHaveAttribute('data-speaking', 'true')
    }
    await expect(page.getByTestId('tap-to-hear'), 'no "tap to hear" button, no notice: nothing went wrong').toHaveCount(0)
    await expect(page.getByTestId('call-notice')).toHaveCount(0)
    await waitForMic(page, 40000)
    const { pieces, clears } = await fake(page)
    expect(clears, 'it was never cut off').toBe(0)
    expect(lineNames(pieces), 'both parts, in order').toEqual(['question0', 'question1'])
    expect(pieces.reduce((sum, p) => sum + p.ms, 0), 'every bit of the 38 seconds was said').toBe(38000)
    expect(Date.now() - startedAt, 'and the microphone opened after all of it, not before').toBeGreaterThan(36000)
    expect(errors, 'no uncaught page errors').toEqual([])
  })

  test('pausing in the middle of the question: nothing is said while paused, and on resume it is asked again from the start before the microphone opens', async ({ page }) => {
    test.setTimeout(150000)
    const server = makeServer({ lineMs: { question0: 8000, question1: 8000 } })
    await startCall(page, server)
    await expect(page.getByTestId('interviewer-stage')).toHaveAttribute('data-speaking', 'true', { timeout: 15000 })
    await expect.poll(async () => (await fake(page)).pieces.length, { timeout: 10000, message: 'the interviewer has started on the question' }).toBeGreaterThan(25)
    const clearsBefore = (await fake(page)).clears
    const askedFirst = () => server.state.speech.filter((s) => (s.kind || 'question') === 'question' && s.qid === 'q1' && s.part === 0).length
    await page.getByTestId('pause-interview').click()
    await expect(page.getByTestId('paused-overlay')).toBeVisible()
    await expect.poll(async () => (await fake(page)).clears, { timeout: 5000, message: 'pausing cuts the sound off at once' }).toBeGreaterThan(clearsBefore)
    expect(await runningRecs(page), 'the microphone is closed while paused').toBe(0)
    const mark = (await fake(page)).pieces.length
    const askedBefore = askedFirst()
    await page.waitForTimeout(1500)
    expect((await fake(page)).pieces.length, 'nothing more is said into the room while paused').toBe(mark)

    await page.getByTestId('resume-interview').click()
    await expect(page.getByTestId('paused-overlay')).toHaveCount(0)
    await expect.poll(askedFirst, { timeout: 8000, message: 'the question was not heard to the end, so it is asked for again' }).toBe(askedBefore + 1)
    await expect(page.getByTestId('interviewer-stage')).toHaveAttribute('data-speaking', 'true', { timeout: 8000 })
    expect(await runningRecs(page), 'the microphone stays closed while it is asked again').toBe(0)
    await waitForMic(page, 30000)
    const after = (await fake(page)).pieces.slice(mark)
    expect(lineNames(after), 'asked again in its two parts').toEqual(['question0', 'question1'])
    expect(after.reduce((sum, p) => sum + p.ms, 0), 'and said in full this time').toBe(16000)
    await expect(page.getByTestId('call-status')).toHaveAttribute('data-phase', 'your_turn')
  })

  test('the call has no microphone switch (Pause is what stops the microphone), and Repeat is there only when it can work', async ({ page }) => {
    const server = makeServer()
    await startCall(page, server)
    await waitForMic(page)
    const call = page.getByTestId('avatar-call')
    await expect(call.getByRole('button', { name: /microphone/i }), 'nothing on the call that silences the recording without stopping the listening').toHaveCount(0)
    await expect(call.getByRole('button', { name: /unmute|mute/i }), 'the one mute button is the interviewer\'s').toHaveCount(1)
    await expect(page.getByTestId('mute-interviewer')).toHaveAccessibleName(/interviewer|sound|voice/i)
    await expect(page.getByTestId('repeat-question')).toBeEnabled()
    await page.getByTestId('pause-interview').click()
    await expect(page.getByTestId('repeat-question'), 'while paused, nothing can be asked').toBeDisabled()
    await expect.poll(() => runningRecs(page), { message: 'and the microphone is closed' }).toBe(0)
  })

  for (const combo of ['Control+Enter', 'Meta+Enter', 'Enter']) {
    test(`typing an answer and pressing ${combo} sends it exactly once`, async ({ page }) => {
      test.setTimeout(150000)
      const errors = watchErrors(page)
      // The page guards this twice (the typed box ignores the Ctrl/Cmd+Enter that the page-wide shortcut already handles, and a send
      // that is already under way is refused), and React's own ordering would usually save it a third time, so this checks the
      // OUTCOME and not either guard alone. The reply comes back at once, so a second, late send could not hide behind "an
      // answer is already being checked": it would land on the next question, and the question count below would show it.
      const server = makeServer({ evalDelayMs: 0 })
      await startCall(page, server)
      await waitForMic(page)
      await page.getByTestId('type-toggle').click()
      const box = page.getByRole('textbox', { name: 'Your answer' })
      await box.fill('I rolled back the release at 2am and wrote the postmortem.')
      await box.press(combo)
      await expect.poll(() => server.state.evaluates.length, { timeout: 10000, message: 'the answer should be sent' }).toBeGreaterThanOrEqual(1)
      await page.waitForTimeout(3500)
      expect(server.state.evaluates, `one answer, one request (${combo})`).toHaveLength(1)
      expect(server.state.evaluates[0].answer).toBe('I rolled back the release at 2am and wrote the postmortem.')
      await expect(page.getByTestId('call-progress')).toHaveText('Question 2 of 3', { timeout: 15000 })
      expect(errors, 'no uncaught page errors').toEqual([])
    })
  }

  test('leaving with words half-said or half-typed asks first and loses nothing if you keep going; confirming leaves without building a report', async ({ page }) => {
    test.setTimeout(150000)
    const errors = watchErrors(page)
    const server = makeServer()
    await startCall(page, server)
    await waitForMic(page)

    // half-said: the recogniser has heard some of an answer that has not been sent yet
    await say(page, 'I think the main thing was', false)
    await page.getByTestId('end-interview').click()
    await expect(page.getByTestId('end-confirm'), 'words are on their way, so leaving asks first').toBeVisible()
    await page.getByTestId('end-confirm-no').click()
    await expect(page.getByTestId('end-confirm')).toHaveCount(0)
    await expect(page.getByTestId('avatar-call'), 'and the call carries on').toBeVisible()

    // half-typed
    await page.getByTestId('type-toggle').click()
    const box = page.getByRole('textbox', { name: 'Your answer' })
    await box.fill('A few words I have typed so far')
    await page.getByTestId('end-interview').click()
    await expect(page.getByTestId('end-confirm'), 'typed words would be lost, so it asks').toBeVisible()
    await page.getByTestId('end-confirm-no').click()
    await expect(page.getByTestId('end-confirm')).toHaveCount(0)
    await expect(box, 'nothing typed was lost').toHaveValue('A few words I have typed so far')

    await page.getByTestId('end-interview').click()
    await page.getByTestId('end-confirm-yes').click()
    await expect(page.getByTestId('avatar-call'), 'the call is gone').toHaveCount(0, { timeout: 10000 })
    await expect(page.getByRole('button', { name: 'Interview mode: Video' }), 'back at the set-up screen').toBeVisible({ timeout: 10000 })
    expect(server.state.completes, 'no report from an interview with no answers').toBe(0)
    expect(server.state.evaluates, 'and nothing was sent as an answer').toHaveLength(0)
    expect(errors, 'no uncaught page errors').toEqual([])
  })

  test('leaving while an answer is still being checked: the late reply changes nothing, nobody speaks after the candidate has gone, and there is no error', async ({ page }) => {
    test.setTimeout(150000)
    const errors = watchErrors(page)
    const server = makeServer({ evalDelayMs: 3500 })
    await startCall(page, server)
    await waitForMic(page)
    await speakAnswer(page)
    await expect.poll(() => server.state.evaluates.length, { timeout: 10000 }).toBe(1)
    await page.getByTestId('end-interview').click()
    await expect(page.getByTestId('end-confirm'), 'an answer is on its way, so leaving asks first').toBeVisible()
    await page.getByTestId('end-confirm-yes').click()
    await expect(page.getByTestId('avatar-call')).toHaveCount(0, { timeout: 10000 })
    await expect(page.getByRole('button', { name: 'Interview mode: Video' })).toBeVisible({ timeout: 10000 })
    const piecesAtLeave = (await fake(page)).pieces.length
    const requestsAtLeave = server.state.speech.length
    // the evaluation comes back after the candidate has gone
    await page.waitForTimeout(6000)
    await expect(page.getByTestId('avatar-call'), 'the call does not come back').toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Interview mode: Video' })).toBeVisible()
    expect((await fake(page)).pieces.length, 'nothing is said after the candidate has gone').toBe(piecesAtLeave)
    expect(server.state.speech.length, 'and no speech is even asked for').toBe(requestsAtLeave)
    expect(server.state.speech.some((q) => q.qid === 'q2'), 'least of all the next question').toBe(false)
    expect(server.state.completes, 'no report is built').toBe(0)
    expect(await runningRecs(page), 'the microphone is closed').toBe(0)
    expect(errors, 'no uncaught page errors').toEqual([])
  })

  test('a whole short interview: the last answer ends it, the interviewer says goodbye while the report is built, and the report appears', async ({ page }) => {
    test.setTimeout(150000)
    const errors = watchErrors(page)
    const server = makeServer({ evalDelayMs: 400, count: 2 })
    await startCall(page, server)
    await waitForMic(page)
    await speakAnswer(page)
    await expect(page.getByTestId('call-progress')).toHaveText('Question 2 of 2', { timeout: 20000 })
    await waitForMic(page, 30000)
    await speakAnswer(page, 'We split the work into two releases and shipped the safe half first.')
    await expect.poll(() => server.state.completes, { timeout: 30000 }).toBe(1)
    await expect(page.getByText('Interview Readiness')).toBeVisible({ timeout: 30000 })
    const lines = lineNames((await fake(page)).pieces)
    expect(lines[lines.length - 1], 'the interviewer closed the call with a goodbye').toBe('closing')
    expect(server.state.speech.filter((s) => s.kind === 'closing'), 'asked for once').toHaveLength(1)
    expect((await fake(page)).stops, 'and the picture connection was closed afterwards').toBeGreaterThan(0)
    expect(errors, 'no uncaught page errors').toEqual([])
  })

  test('if the picture cannot connect, the page carries on in the normal voice with the question written down', async ({ page }) => {
    const server = makeServer()
    // The notice (a toast) lives only a few seconds, so a watcher in the page keeps its words the moment they appear.
    await page.addInitScript(() => {
      window.__notices = []
      const look = () => {
        const m = document.body && document.body.textContent.match(/The live video interviewer[^.]*\.[^.]*\./)
        if (m && !window.__notices.includes(m[0])) window.__notices.push(m[0])
      }
      new MutationObserver(look).observe(document, { subtree: true, childList: true, characterData: true })
    })
    await startCall(page, server, { simli: { failStart: true } }).catch(() => {})
    // The call may flash up for a moment and then hands over: what matters is where the candidate ends up.
    await expect(page.getByTestId('avatar-call')).toHaveCount(0, { timeout: 20000 })
    await expect(page.getByText(Q[0].question).first(), 'the question is on the screen in the normal interview').toBeVisible({ timeout: 20000 })
    await expect.poll(() => page.evaluate(() => window.__spoken.length), { timeout: 20000, message: 'and the normal voice asks it' }).toBeGreaterThan(0)
    const notices = await page.evaluate(() => window.__notices)
    expect(notices, 'the candidate is told once, in plain words').toHaveLength(1)
    expect(notices[0], 'the message does not use the word avatar').not.toMatch(/avatar/i)
    expect(notices[0]).toContain('could not connect')
    expect(notices[0]).toContain('standard voice interview')
  })

  for (const [label, width, height] of [['phone-portrait', 390, 844], ['phone-landscape', 844, 390], ['tablet', 820, 1180], ['big-screen', 1920, 1080]]) {
    test(`the call fits a ${label} screen (${width}x${height}): the picture fills it, nothing overflows, every control is reachable`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      const server = makeServer()
      await startCall(page, server)
      await waitForMic(page)
      const vp = page.viewportSize()
      const video = await page.getByTestId('interviewer-video').boundingBox()
      expect(video.width).toBeGreaterThanOrEqual(vp.width - 2)
      expect(video.height).toBeGreaterThanOrEqual(vp.height - 2)
      for (const id of ['call-controls', 'self-view', 'call-progress', 'live-caption']) {
        const b = await page.getByTestId(id).boundingBox()
        expect(b, `${id} should be on the screen`).not.toBeNull()
        expect(b.x, `${id} starts inside the window`).toBeGreaterThanOrEqual(-1)
        expect(b.y, `${id} starts inside the window`).toBeGreaterThanOrEqual(-1)
        expect(b.x + b.width, `${id} does not run off the right`).toBeLessThanOrEqual(vp.width + 1)
        expect(b.y + b.height, `${id} does not run off the bottom`).toBeLessThanOrEqual(vp.height + 1)
      }
      for (const id of ['repeat-question', 'captions-toggle', 'mute-interviewer', 'type-toggle', 'pause-interview', 'end-interview']) {
        const b = await page.getByTestId(id).boundingBox()
        expect(b, `${id} should be on the screen`).not.toBeNull()
        expect(b.x + b.width, `${id} inside the width`).toBeLessThanOrEqual(vp.width + 1)
        expect(b.y + b.height, `${id} inside the height`).toBeLessThanOrEqual(vp.height + 1)
        expect(Math.min(b.width, b.height), `${id} is big enough to hit with a thumb`).toBeGreaterThanOrEqual(40)
      }
      const self = await page.getByTestId('self-view').boundingBox()
      expect(self.width * self.height, 'self-view stays small').toBeLessThan(vp.width * vp.height * 0.1)
      await shot(page, `call-9-${label}`)
      // The call is exactly the window, and nothing inside it is wider than the window (the call hides what is outside it,
      // but a control cut off at the edge is a control a thumb cannot reach). The page BEHIND the call is locked by it
      // (body overflow hidden, asserted in the first test). On a phone that page has a sideways overshoot of its own:
      // the shared page wrapper (packages/ui/os/Room.jsx, -mx-6 inside a px-4 main) is 8 px too wide below 640 px on EVERY
      // dashboard page. That is not the call's, so it is reported in the failure text but not asserted here.
      const wide = await page.evaluate(() => {
        const vw = window.innerWidth
        const vh = window.innerHeight
        const describe = (el) => `<${el.tagName.toLowerCase()}${el.getAttribute('data-testid') ? `[${el.getAttribute('data-testid')}]` : ''}${el.className && typeof el.className === 'string' ? `.${el.className.split(/\s+/).slice(0, 3).join('.')}` : ''}>`
        const inCall = []
        for (const el of document.querySelectorAll('[data-testid="avatar-call"] *')) {
          const r = el.getBoundingClientRect()
          if (r.width > 0 && r.right > vw + 1) inCall.push(`${describe(el)} right=${Math.round(r.right)}`)
        }
        const c = document.querySelector('[data-testid="avatar-call"]').getBoundingClientRect()
        return { vw, vh, inCall: inCall.slice(0, 8), callBox: { x: Math.round(c.x), y: Math.round(c.y), w: Math.round(c.width), h: Math.round(c.height) }, pageScrollWidth: document.documentElement.scrollWidth }
      })
      expect(wide.inCall, `nothing in the call is wider than the window: ${JSON.stringify(wide)}`).toEqual([])
      expect(wide.callBox, 'the call is exactly the window').toEqual({ x: 0, y: 0, w: wide.vw, h: wide.vh })
    })
  }
})

// Without a live interviewer the video interview is the normal one: the honest line is only for a face that is an AI.
test.describe('video interview without a live picture', () => {
  test.skip(!CAN_RUN, SKIP_WHY)
  test('no live interviewer: no "AI-led" line, no call screen', async ({ page }) => {
    const server = makeServer({ avatar: { available: false, provider: 'none', reason: 'off' } })
    await server.install(page)
    await prepare(page)
    await page.goto('/interview', { waitUntil: 'domcontentloaded' })
    await chooseMode(page, 'Video')
    await page.getByRole('button', { name: /start video interview/i }).click()
    await page.getByRole('button', { name: /enable camera/i }).click()
    await expect(page.getByRole('button', { name: /i'm ready/i })).toBeVisible({ timeout: 15000 })
    await expect(page.getByTestId('ai-disclosure')).toHaveCount(0)
    await page.getByRole('button', { name: /i'm ready/i }).click()
    await expect(page.getByText(Q[0].question).first()).toBeVisible({ timeout: 30000 })
    await expect(page.getByTestId('avatar-call')).toHaveCount(0)
  })
})
