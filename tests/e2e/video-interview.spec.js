// The video interview, promoted where a visitor looks, in a real browser.
//
// tests/policy/policy-content.test.mjs checks the WORDS without a browser (numbers against the plan catalog, links, what is said about
// recording). This spec checks the places as they are DRAWN and what they DO:
//
//   - /video-interview: answers 200, has one h1, a title, a canonical link and valid breadcrumb and FAQ markup; nothing runs off the
//     side of the screen at desktop (1280px), tablet (768px) or phone (390px) width; four steps, four points and a plan table that
//     shows, for every plan, the numbers the plan catalog gives it; questions that open and close; and every answer is in the page
//     for a visitor (or a search engine) without JavaScript;
//   - the home page: the video interview section, the plans that include one, the buttons that lead on, and the site title and description;
//   - the footer of an ordinary page: it leads with the video interview and links to the page about it;
//   - the plan cards on /pricing: the video question comes first on every card, opens, matches the catalog and links to the page;
//   - the interviewer screen on /video-interview and /pricing: nine interviewers to pick from, a face that moves, a button that makes the
//     chosen one ask an example question (the line is shown as text, the mouth follows the voice, Stop ends it, the keyboard works), and
//     what happens on a device with no speech engine or a voice that never starts;
//   - the sitemap lists the page.
//
// The numbers are worked out here again from the plan catalog (not read from packages/seo/video-interview.js), so a mistake in that file
// cannot hide behind itself. A picture of every place is saved for a human to look at.
//
// Run:  npm run test:e2e:video-interview   (the harness starts a throwaway copy of the app with Clerk stubbed)
//       E2E_PORT=3110 chooses the port, VIDEO_SHOTS_DIR=<folder> chooses where the screenshots go.
// The harness stubs Clerk as "signed in", so the signed-out button ("Start free") of the page is not drawn here; the content test checks
// that VideoCta.jsx links to /sign-up.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, expect } from '@playwright/test'
import { SEED_PLANS, VOICE_PACK, accessDays, formatInr, planLimits, UNLIMITED } from '../../services/entitlements/plan.catalog.js'
import { BUSINESS } from '../../packages/seo/business.js'
import { INTERVIEWER_CHARACTERS } from '../../services/interview/interviewer-persona.js'

test.describe.configure({ timeout: 240_000 }) // the first request to each page compiles it, which is slow in `next dev`

const SHOTS_DIR = process.env.VIDEO_SHOTS_DIR || path.join(os.tmpdir(), 'ncj-video-shots')
fs.mkdirSync(SHOTS_DIR, { recursive: true })

// The words under the interviewer screens. They say what the screen is (a preview of drawn faces and the device's own voice) and what a real
// interview uses instead (services/interview/avatar/index.js: our voice, and a lifelike face only when the video service is available), and
// that the nine come in turn (services/interview/interviewer-persona.js, resolveInterviewerForNumber), so nobody expects to choose.
const STAGE_CAPTION = 'A preview: drawn faces and your device’s own voice, made in your browser. A real interview uses our voice and, when the video service is on, a lifelike face, with the nine interviewers in turn.'
const HOME_CAPTION = 'A preview: drawn faces and your device’s own voice. A real interview uses our voice and, when the video service is on, a lifelike face, with the nine interviewers in turn.'
const PICKER_LABEL = 'Hear an example question from each interviewer'
// /pricing and /video-interview show "Payments are opening soon" when no public payment key is set (the harness starts the app with this process's environment).
// So do the footer, the home page's video section and the FAQ answer about video interviews, with the shorter line below (PAYMENTS_SOON_NOTE in
// packages/seo/video-interview.js): they quote a price or name a paid plan, and a price beside "Start free" must not suggest that anyone can pay today.
const PAYMENTS_OFF = !(process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || '').trim()
const PAYMENTS_SOON_NOTE = 'Payments are opening soon, so the paid plans and the extra video interview cannot be bought yet.'

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'phone', width: 390, height: 844 },
]
const WIDE_AND_PHONE = VIEWPORTS.filter((v) => v.name !== 'tablet')

// Console noise that comes from the test setup (no database, no analytics, no network) and says nothing about these pages.
const IGNORABLE_CONSOLE = /Failed to load resource|net::ERR_|the server responded with a status of|favicon|googletagmanager|clarity\.ms|sentry/i
// Words that must never be drawn on a public page.
const FORBIDDEN_TEXT = /\bundefined\b|\[object Object\]|\bNaN\b|\bnull\b|Founding|Free during Beta|JobHunter|lorem ipsum|\bTBD\b/i

// ---------------------------------------------------------------------------------------------------------------------
// What the plan catalog says, worked out here
// ---------------------------------------------------------------------------------------------------------------------

// The plans in the order the Pricing page shows them.
const LAYOUT_ORDER = ['free', 'trial_pass', 'basic_monthly', 'basic_yearly', 'premium_monthly', 'premium_yearly']
const rank = (plan) => {
  const at = LAYOUT_ORDER.indexOf(plan.code)
  return at === -1 ? LAYOUT_ORDER.length + (plan.display_order || 0) : at
}
const SHOWN = SEED_PLANS.filter((p) => p.visible !== false && p.active !== false).sort((a, b) => rank(a) - rank(b))
const WITH_VIDEO = SHOWN.filter((p) => planLimits(p).voiceInterviews !== 0)
const FREE = SEED_PLANS.find((p) => p.code === 'free')
const TRIAL = SEED_PLANS.find((p) => p.code === 'trial_pass')
const FREE_HAS_VIDEO = !!FREE && planLimits(FREE).voiceInterviews !== 0
const FREE_DAYS = FREE ? accessDays(FREE) : 0
const EVERY_PAID_HAS_VIDEO = SHOWN.filter((p) => p.price_paise > 0).every((p) => planLimits(p).voiceInterviews !== 0)
const TRIAL_HAS_VIDEO = !!TRIAL && planLimits(TRIAL).voiceInterviews !== 0

// The sentence that stands beside every "Start free" button, so the button never suggests that a video interview is free when it is not.
// Worked out here from the catalog (packages/seo/video-interview.js has its own copy, startFreeNote()).
const START_FREE_NOTE = FREE_HAS_VIDEO
  ? 'The Free plan needs no payment and includes a video interview.'
  : EVERY_PAID_HAS_VIDEO
    ? `The Free plan needs no payment. Video interviews come with every paid plan${TRIAL_HAS_VIDEO ? `, including the ${TRIAL.name} (${formatInr(TRIAL.price_paise)} for ${TRIAL.duration_days} days)` : ''}.`
    : 'The Free plan needs no payment. Paid plans give you more.'

// The promise in the footer ("A free plan"), worked out the same way (freePlanPromise()).
const FREE_PROMISE = (() => {
  const start = FREE_DAYS ? `Start free for ${FREE_DAYS} ${FREE_DAYS === 1 ? 'day' : 'days'}, with no payment.` : 'Start without paying.'
  if (FREE_HAS_VIDEO) return `${start} A video interview is included.`
  if (EVERY_PAID_HAS_VIDEO) return `${start} Video interviews come with every paid plan${TRIAL_HAS_VIDEO ? `, including the ${TRIAL.name}` : ''}.`
  return `${start} Paid plans give you more.`
})()

// How a plan's video interviews are counted, in the words of the Pricing table: "1 during the 7 days", "2 a month", "Not included".
function allowance(plan) {
  const n = planLimits(plan).voiceInterviews
  if (n === 0) return 'Not included'
  if (n === UNLIMITED) return 'Unlimited'
  const days = accessDays(plan)
  if (plan.trial) return `${n} during the ${plan.duration_days} days`
  if (days) return `${n} during the ${days} ${days === 1 ? 'day' : 'days'}`
  return `${n} a month`
}

const squash = (text) => (text || '').replace(/\s+/g, ' ').trim()
const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// ---------------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------------

async function open(page, url) {
  const problems = []
  page.on('pageerror', (error) => problems.push(`uncaught: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (!IGNORABLE_CONSOLE.test(text)) problems.push(`console.error: ${text.slice(0, 300)}`)
  })
  const response = await page.goto(url, { waitUntil: 'load', timeout: 200_000 })
  await page.locator('h1').first().waitFor({ state: 'visible', timeout: 60_000 })
  return { response, problems }
}

// The first visit shows the cookie banner. Answer it the privacy-friendly way, as a visitor would.
async function rejectCookies(page) {
  const reject = page.getByRole('button', { name: 'Reject', exact: true })
  try {
    await reject.click({ timeout: 10_000 })
    await expect(reject).toBeHidden()
  } catch {
    // The banner did not show: nothing to answer.
  }
}

// Scrolls a screen into view without holding on to its element. Getting near the screen is what makes the page fetch the live one, which
// takes the resting one's place in the page; an action that is in the middle of using the old element fails with "Element is not attached
// to the DOM". (A locator that is looked up again each time, such as the ones the tests use after this, is not affected.)
async function bringIntoView(page, testid) {
  await page.evaluate((id) => { const el = document.querySelector(`[data-testid="${id}"]`); if (el) el.scrollIntoView({ block: 'center' }) }, testid)
}

async function settle(page) {
  await page.evaluate(() => document.fonts && document.fonts.ready)
  await page.waitForTimeout(400)
}

async function shot(page, name) {
  await settle(page)
  await page.screenshot({ path: path.join(SHOTS_DIR, `${name}.png`), fullPage: true })
}

// `next dev` sends the page first and its scripts a little later. A click before they arrive does nothing, so wait until React has taken
// over the element a test is about to use.
async function hydrated(page, selector) {
  await page.waitForFunction((sel) => {
    const el = document.querySelector(sel)
    return Boolean(el) && Object.keys(el).some((key) => key.startsWith('__reactFiber') || key.startsWith('__reactProps'))
  }, selector, { timeout: 60_000 })
  await page.waitForTimeout(200)
}

// Anything that reaches past the edge of the screen. The page itself must never scroll sideways (that is what a visitor on a phone
// would notice), and every box that sticks out is listed, with one allowance: a shape that is only decoration (no text, no link, no
// picture inside) that sits inside a box which cuts it off before the screen edge. Text, links and pictures get no such allowance.
async function overflowing(page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const found = []
    const sideways = document.documentElement.scrollWidth
    if (sideways > width + 1) found.push(`page: scrolls sideways (the page is ${sideways}px wide on a ${width}px screen)`)
    const outside = (box) => box.right > width + 1 || box.left < -1
    const CONTENT = 'a, button, input, select, textarea, img, picture, video, canvas, iframe'
    const isDecoration = (el) => !(el.textContent || '').trim() && !el.matches(CONTENT) && !el.querySelector(CONTENT)
    const cutOffInsideScreen = (el) => {
      for (let parent = el.parentElement; parent && parent !== document.documentElement; parent = parent.parentElement) {
        if (/^(hidden|clip|auto|scroll)$/.test(getComputedStyle(parent).overflowX) && !outside(parent.getBoundingClientRect())) return true
      }
      return false
    }
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('[role="region"][tabindex="0"]') || el.closest('.sr-only') || el.classList.contains('sr-only')) continue
      if (el.closest('nextjs-portal')) continue
      // a row built to scroll sideways inside the screen (the section pills on a phone): what is scrolled out of view is not overflow
      const scrollRow = el.closest('[data-scroll-row]')
      if (scrollRow && !outside(scrollRow.getBoundingClientRect())) continue
      const box = el.getBoundingClientRect()
      if (box.width === 0 || box.height === 0) continue
      if (outside(box)) {
        if (isDecoration(el) && cutOffInsideScreen(el)) continue
        const where = el.closest('header') ? 'header' : el.closest('footer') ? 'footer' : 'page'
        const name = typeof el.className === 'string' ? el.className : el.getAttribute('class') || ''
        found.push(`${where}: <${el.tagName.toLowerCase()} class="${name.slice(0, 60)}"> left=${Math.round(box.left)} right=${Math.round(box.right)} "${(el.textContent || '').trim().slice(0, 40)}"`)
      }
      if (found.length >= 8) break
    }
    return found
  })
}

// The first visit to a page costs 15 to 25 seconds of compiling in `next dev` on a small machine. Ask for every page the spec visits once,
// before the first test, so the first test on each page does not measure a half-built page.
test.beforeAll(async () => {
  test.setTimeout(900_000)
  const base = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000'
  for (const route of ['/', '/video-interview', '/pricing', '/terms', '/faq', '/sitemap.xml']) {
    try {
      const response = await fetch(new URL(route, base), { signal: AbortSignal.timeout(200_000) })
      await response.arrayBuffer()
    } catch {
      // nothing to do here: the tests that need this page will say what went wrong
    }
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// /video-interview
// ---------------------------------------------------------------------------------------------------------------------

for (const vp of VIEWPORTS) {
  test.describe(`/video-interview @ ${vp.name} ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test('is drawn correctly', async ({ page }) => {
      const where = `/video-interview @ ${vp.name}`
      const { response, problems } = await open(page, '/video-interview')
      await rejectCookies(page)
      expect.soft(response && response.status(), `${where}: HTTP status`).toBe(200)
      await expect.soft(page, `${where}: tab title`).toHaveTitle(new RegExp(`video.* · ${escapeRe(BUSINESS.brand)}$`, 'i'))
      await expect.soft(page.locator('h1'), `${where}: exactly one h1`).toHaveCount(1)
      await expect.soft(page.locator('h1'), `${where}: the h1 names the live AI interviewer`).toContainText(/live AI interviewer/i)

      const canonical = (await page.locator('link[rel="canonical"]').first().getAttribute('href')) || ''
      expect.soft(canonical.endsWith('/video-interview'), `${where}: canonical link ends with /video-interview (got "${canonical}")`).toBe(true)
      const robots = await page.evaluate(() => (document.querySelector('meta[name="robots"]') || { getAttribute: () => '' }).getAttribute('content') || '')
      expect.soft(/noindex/i.test(robots), `${where}: the page may be indexed (robots: "${robots}")`).toBe(false)
      const description = await page.evaluate(() => (document.querySelector('meta[name="description"]') || { getAttribute: () => '' }).getAttribute('content') || '')
      expect.soft(/video/i.test(description) && description.length > 60 && description.length <= 300, `${where}: has a description about video interviews that fits a search result (${description.length} characters)`).toBe(true)

      // structured data: valid JSON, a breadcrumb of two steps, and one FAQ entry per question on the page
      const blocks = await page.$$eval('script[type="application/ld+json"]', (nodes) => nodes.map((n) => n.textContent || ''))
      const docs = []
      blocks.forEach((text, i) => {
        try { docs.push(JSON.parse(text)) } catch (error) { expect.soft(false, `${where}: JSON-LD block ${i} is valid JSON (${error.message})`).toBe(true) }
      })
      const nodes = docs.flatMap((d) => (Array.isArray(d['@graph']) ? d['@graph'] : [d]))
      const crumbs = nodes.find((n) => n['@type'] === 'BreadcrumbList')
      expect.soft(crumbs && crumbs.itemListElement.map((i) => i.name), `${where}: breadcrumb is Home, then Video interviews`).toEqual(['Home', 'Video interviews'])
      const faqNode = nodes.find((n) => n['@type'] === 'FAQPage')
      const asked = await page.locator('#faq details').count()
      expect.soft(asked >= 5, `${where}: at least five questions on the page (found ${asked})`).toBe(true)
      expect.soft(faqNode && faqNode.mainEntity.length, `${where}: the FAQ markup has one entry for each question on the page`).toBe(asked)
      expect.soft(faqNode && faqNode.mainEntity.every((q) => /\?$/.test(q.name) && (q.acceptedAnswer?.text || '').length > 40), `${where}: every FAQ entry is a question with an answer`).toBe(true)

      // the four steps and the four points
      const steps = page.locator('#how-it-works ol > li')
      await expect.soft(steps, `${where}: four steps`).toHaveCount(4)
      await expect.soft(page.locator('#how-it-works ol > li h3'), `${where}: each step has a heading`).toHaveCount(4)
      await expect.soft(page.locator('#what-you-get ul > li'), `${where}: four points`).toHaveCount(4)
      await expect.soft(page.getByTestId('stage-caption'), `${where}: the picture says it is a preview, and what a real interview uses`).toHaveText(STAGE_CAPTION)

      // the steps repeat the real set-up screen, and the camera is a choice
      const stepsText = squash(await page.locator('#how-it-works').innerText())
      expect.soft(stepsText, `${where}: step 1 lists the interview types of the set-up screen`).toContain('behavioral, technical, HR or scenario')
      expect.soft(stepsText, `${where}: step 1 lists the question counts of the set-up screen`).toContain('3, 5, 7 or 10 questions')
      expect.soft(stepsText, `${where}: step 2 offers a voice-only or a text interview instead of the camera`).toContain('voice-only or a text interview')
      expect.soft(stepsText, `${where}: step 3 says a thin answer usually gets a follow-up (not always)`).toContain('usually gets a follow-up')
      const pointsText = squash(await page.locator('#what-you-get ul').innerText())
      expect.soft(pointsText, `${where}: the camera is a choice, and a text interview has its own allowance`).toContain('a text interview has its own')

      // a Start free button never stands alone: the note beside it says what the Free plan does and does not include
      const notes = page.getByTestId('video-cta-note')
      await expect.soft(notes, `${where}: a note beside each of the two button rows`).toHaveCount(2)
      for (const note of await notes.allInnerTexts()) expect.soft(squash(note), `${where}: the note beside the buttons`).toBe(START_FREE_NOTE)
      // the page quotes prices, so it says when the paid ways in cannot be bought yet (the way /pricing does), in the page and in the FAQ markup
      await expect.soft(page.getByTestId('video-payments-note'), `${where}: "Payments are opening soon" is shown exactly when no payment key is set`).toHaveCount(PAYMENTS_OFF ? 1 : 0)
      const tryIt = squash(await page.locator('details#try-it').textContent())
      expect.soft(tryIt.includes('Payments are opening soon'), `${where}: the answer "Can I try one without a paid plan?" says so exactly when no payment key is set`).toBe(PAYMENTS_OFF)
      const tryEntry = faqNode && faqNode.mainEntity.find((q) => /without a paid plan/i.test(q.name))
      expect.soft(Boolean(tryEntry && /Payments are opening soon/.test(tryEntry.acceptedAnswer?.text || '')), `${where}: and so does that answer in the FAQ markup`).toBe(PAYMENTS_OFF)

      // words an earlier draft used that the product does not support
      const mainText = squash(await page.locator('main').innerText())
      expect.soft(mainText.match(/\bpanel\b|live call|guarantee|\bbuy\b/i), `${where}: no "panel", "live call", "guarantee" or "buy" on the page`).toBeNull()

      // the page says only what the Privacy Policy says about recording, and links to it
      await expect.soft(page.locator('a[href="/privacy#audio-video"]').first(), `${where}: links to what is recorded`).toBeVisible()

      // the footer of every page leads with the video interview
      await expect.soft(page.locator('footer a[href="/video-interview"]').first(), `${where}: the footer links to this page`).toBeAttached()

      const text = await page.locator('body').innerText()
      const bad = text.match(FORBIDDEN_TEXT)
      expect.soft(bad && bad[0], `${where}: no placeholder, broken or old-brand text on the page`).toBeFalsy()
      expect.soft(await overflowing(page), `${where}: nothing reaches past the screen edge`).toEqual([])
      expect.soft(problems, `${where}: no uncaught error and no console error`).toEqual([])
      await shot(page, `video-interview-${vp.name}`)
    })
  })
}

test.describe('/video-interview: what it says (desktop)', () => {
  test.use({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height } })

  test('the plan table shows every plan with the numbers the catalog gives it, and the extra video interview', async ({ page }) => {
    await open(page, '/video-interview')
    await rejectCookies(page)
    const rows = page.locator('#plans tbody tr')
    await expect.soft(rows, 'one row per plan, and one for the extra video interview').toHaveCount(SHOWN.length + 1)
    const order = await rows.evaluateAll((els) => els.map((el) => el.getAttribute('data-plan')))
    expect.soft(order, 'the plans come in the order of the Pricing page, the extra video interview last').toEqual([...SHOWN.map((p) => p.code), 'extra'])

    for (const plan of SHOWN) {
      const row = page.locator(`#plans tbody tr[data-plan="${plan.code}"]`)
      const cells = (await row.locator('th, td').allInnerTexts()).map(squash)
      expect.soft(cells[0], `${plan.name}: the plan's name`).toBe(plan.name)
      expect.soft(cells[1].startsWith(formatInr(plan.price_paise)), `${plan.name}: the price starts with ${formatInr(plan.price_paise)} (got "${cells[1]}")`).toBe(true)
      expect.soft(cells[2], `${plan.name}: the allowance is "${allowance(plan)}"`).toBe(allowance(plan))
    }
    const extra = (await page.locator('#plans tbody tr[data-plan="extra"]').locator('th, td').allInnerTexts()).map(squash)
    expect.soft(extra[0], 'the extra video interview is named as in the catalog').toBe(VOICE_PACK.name)
    expect.soft(extra[1].startsWith(formatInr(VOICE_PACK.price_paise)), `the extra video interview costs ${formatInr(VOICE_PACK.price_paise)} (got "${extra[1]}")`).toBe(true)
    expect.soft(extra[2], 'it says how many it adds, and that it works on any plan').toContain(`${VOICE_PACK.credits} on any plan`)

    // the links under the table lead on to the Pricing page
    await expect.soft(page.locator('#plans a[href="/pricing#compare"]'), 'a link to the comparison table').toBeVisible()
    await expect.soft(page.locator('#plans a[href="/pricing#extra-voice-interview"]'), 'a link to the extra video interview').toBeVisible()
  })

  test('the questions open and close, Open all and Close all work, and the answers say what the catalog and the Privacy Policy say', async ({ page }) => {
    await open(page, '/video-interview')
    await rejectCookies(page)
    await hydrated(page, '#faq button')
    const faq = page.locator('#faq')
    const items = faq.locator('details')
    const total = await items.count()
    await expect.soft(faq.locator('details[open]'), 'every question starts closed').toHaveCount(0)
    await expect.soft(faq.locator('summary h3').first(), 'the question itself is always on screen').toBeVisible()

    await items.first().locator('summary').click()
    await expect.soft(items.first(), 'a click opens a question').toHaveAttribute('open', '')
    await items.first().locator('summary').click()
    await expect.soft(items.first(), 'a second click closes it').not.toHaveAttribute('open', '')

    await faq.getByRole('button', { name: 'Open all' }).click()
    await expect.soft(faq.locator('details[open]'), '"Open all" opens every question').toHaveCount(total)
    await faq.scrollIntoViewIfNeeded()
    await shot(page, 'video-interview-faq-open-desktop')
    await faq.getByRole('button', { name: 'Close all' }).click()
    await expect.soft(faq.locator('details[open]'), '"Close all" closes every question').toHaveCount(0)

    // how many: one line per plan, in the words of the Pricing table
    const howMany = await page.locator('details#how-many').evaluate((el) => [...el.querySelectorAll('li')].map((li) => (li.textContent || '').replace(/\s+/g, ' ').trim()))
    expect.soft(howMany, 'the answer "How many video interviews do I get?" lists every plan with its allowance').toEqual(SHOWN.map((p) => `${p.name}: ${allowance(p)}`))
    const howManyText = squash(await page.locator('details#how-many').textContent())
    expect.soft(howManyText, 'and says what an extra one costs').toContain(formatInr(VOICE_PACK.price_paise))

    // try one without a paid plan
    const tryIt = squash(await page.locator('details#try-it').textContent())
    if (FREE_HAS_VIDEO) expect.soft(tryIt, 'the Free plan includes a video interview, and the answer says so').toContain('The Free plan includes a video interview')
    else {
      expect.soft(tryIt, 'the Free plan has none, and the answer says so').toContain('The Free plan does not include a video interview')
      expect.soft(tryIt, 'the way in: an extra video interview, with its price').toContain(formatInr(VOICE_PACK.price_paise))
      if (TRIAL && planLimits(TRIAL).voiceInterviews) {
        expect.soft(tryIt, 'the way in: the Trial Pass, with its price and length').toContain(`${formatInr(TRIAL.price_paise)} for ${TRIAL.duration_days} days`)
      }
    }

    // what is recorded: the sentences of the Privacy Policy, and a link to it
    const recorded = squash(await page.locator('details#recorded').textContent())
    expect.soft(recorded, 'recording: only video interviews are recorded').toContain('Only video interviews are recorded')
    expect.soft(recorded, 'recording: both the full recording and an audio-only copy are uploaded when the interview ends').toContain('also makes a separate audio-only copy')
    expect.soft(recorded, 'recording: the transcript is made by OpenAI and saved encrypted').toMatch(/OpenAI to make a transcript[\s\S]*encrypted form/)
    expect.soft(recorded, 'recording: files are held in the memory of the servers and can be lost on a restart').toContain('held in the memory of our application servers')
    expect.soft(recorded, 'recording: ... so one can be lost when the servers restart').toContain('can be lost when our servers restart')
    await expect.soft(page.locator('details#recorded a[href="/privacy#audio-video"]'), 'recording: links to the Privacy Policy section').toHaveCount(1)
    await expect.soft(page.locator(`details#recorded a[href="mailto:${BUSINESS.emails.privacy}"]`), 'recording: deletion is asked for at the privacy address').toHaveCount(1)

    // is it optional, and what is on the other end
    const camera = squash(await page.locator('details#camera').textContent())
    expect.soft(camera, 'camera: voice only uses the same allowance as video and a text interview has its own').toContain('uses the same allowance as a video interview')
    expect.soft(camera, 'camera: ... and says which interviews are recorded').toContain('Only video interviews are recorded')
    const person = squash(await page.locator('details#real-person').textContent())
    expect.soft(person, 'real person: the interviewer is said to be an AI').toContain('The interviewer is an AI, not a person')
    expect.soft(person, 'real person: a face is promised only when the video service is available').toContain('a face moves with the voice when our video service is available')
    expect.soft(person, 'real person: ... "usually" with a face is not promised').not.toContain('usually with an animated face')
    expect.soft(person, 'real person: and the voice alone is the fallback').toContain('carries on with the voice alone')
    expect.soft(person, 'real person: it is practice, never a hiring decision or a job promise').toMatch(/not a hiring decision[\s\S]*never promise a job/)
    const need = squash(await page.locator('details#what-you-need').textContent())
    expect.soft(need, 'what you need: a resume in the account').toContain('A resume saved in your account')
    expect.soft(need, 'what you need: a browser that can turn speech into text, with the ones the interview page names').toMatch(/Chrome, Edge or Safari 14\.5/)
  })

  test('every link in the page answers, and the buttons lead to the interview page and the plans', async ({ page }) => {
    const { problems } = await open(page, '/video-interview')
    await rejectCookies(page)
    const cta = page.getByTestId('video-cta').first()
    // Clerk is stubbed as signed in, so the first button opens the interview page
    await expect.soft(cta.getByRole('link', { name: /Open the interview page/ }), 'the first button opens the interview page').toHaveAttribute('href', '/interview')
    await expect.soft(cta.getByRole('link', { name: 'See the plans' }), 'the second button leads to the video interview plans').toHaveAttribute('href', '/pricing#video-interview')
    await expect.soft(page.getByTestId('video-cta'), 'a button row at the top and one at the bottom').toHaveCount(2)

    const hrefs = await page.$$eval('main a[href]', (links) => links.map((a) => a.getAttribute('href')))
    // /interview needs a signed-in session and a database; its address is checked above, not requested here
    const routes = [...new Set(hrefs.filter((h) => h.startsWith('/') && !h.startsWith('//')).map((h) => h.split('#')[0]).filter((h) => h && h !== '/interview'))]
    expect.soft(routes.length >= 3, `the page links to at least three other pages (${routes.join(', ')})`).toBe(true)
    for (const route of routes) {
      const answer = await page.request.get(route, { maxRedirects: 0, timeout: 200_000 })
      expect.soft(answer.status() < 400, `the link ${route} answers (got ${answer.status()})`).toBe(true)
    }
    for (const href of hrefs.filter((h) => h.startsWith('/') && h.includes('#'))) {
      const [route, id] = href.split('#')
      if (route === '/video-interview' || route === '') {
        expect.soft(await page.locator(`#${id}`).count(), `${href} has a target on this page`).toBeGreaterThan(0)
      }
    }
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })
})

test('a visitor without JavaScript, or a search engine, still reads the steps, the plans and every answer', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: VIEWPORTS[2].width, height: VIEWPORTS[2].height }, baseURL })
  try {
    const warm = await context.request.get(new URL('/video-interview', baseURL).toString(), { timeout: 200_000 })
    expect(warm.status(), 'the warm-up request').toBe(200)
    await warm.body()
    const page = await context.newPage()
    await page.goto('/video-interview', { waitUntil: 'load', timeout: 200_000 })
    await expect.soft(page.locator('h1'), 'without JavaScript: the heading is there').toContainText(/live AI interviewer/i)
    await expect.soft(page.locator('#how-it-works ol > li'), 'without JavaScript: the four steps are there').toHaveCount(4)
    await expect.soft(page.locator('#plans tbody tr'), 'without JavaScript: the plan table is there').toHaveCount(SHOWN.length + 1)
    const answers = await page.locator('#faq details').evaluateAll((els) => els.map((el) => (el.textContent || '').trim().length))
    expect.soft(answers.length >= 5 && answers.every((n) => n > 80), `without JavaScript: every question has its answer in the page (lengths ${JSON.stringify(answers)})`).toBe(true)
    // the interviewer screen is drawn by the server: the face (still), the name, the question and the caption, and no button that would do nothing
    const noScript = page.getByTestId('interviewer-stage')
    await expect.soft(noScript, 'without JavaScript: the interviewer screen is there').toHaveCount(1)
    await expect.soft(noScript.getByTestId('stage-face-still').locator('svg'), 'without JavaScript: the first interviewer\'s face is drawn').toHaveCount(1)
    await expect.soft(noScript.getByTestId('internal-interviewer-face'), 'without JavaScript: the moving face is not there (it needs scripts)').toHaveCount(0)
    await expect.soft(noScript.getByTestId('stage-name'), 'without JavaScript: the interviewer is named and called an AI interviewer').toContainText('AI interviewer')
    await expect.soft(noScript.getByTestId('stage-line'), 'without JavaScript: the first interviewer\'s line is on the screen').toContainText(`I'm ${ROSTER[0].first}.`)
    await expect.soft(noScript.getByTestId('stage-speak'), 'without JavaScript: no button that would do nothing').toHaveCount(0)
    await expect.soft(page.getByTestId('stage-caption'), 'without JavaScript: the caption says it is a preview').toHaveText(STAGE_CAPTION)
  } finally {
    await context.close()
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// The interviewer screen: nine moving interviewers on /video-interview and /pricing
// ---------------------------------------------------------------------------------------------------------------------
// The people are the product's own roster. The sound is the visitor's own device voice, which a test browser does not have, so a stand-in
// speech engine is installed before the page loads. It behaves like the real one where it matters here: it announces the start, every word
// and the end, and it reports "canceled" when it is stopped. What the tests prove is the wiring (the right line, a voice of the right
// kind, the mouth following the words, Stop, switching) and what a visitor sees when there is no engine, or an engine that never starts.
const ROSTER = INTERVIEWER_CHARACTERS.map((c) => ({
  id: c.id,
  name: c.displayName,
  first: c.displayName.split(/\s+/)[0].replace(/\.$/, ''),
  woman: c.visual.genderPresentation === 'woman',
}))
const WOMEN_VOICES = ['Samantha', 'Karen']
const MEN_VOICES = ['Daniel', 'Alex']

// mode:
//   'works'    every voice is installed on the device; start, every word, end
//   'silent'   the engine accepts the line and never starts
//   'none'     no speech engine at all
//   'late'     the list of voices is empty until the test calls window.__speech.releaseVoices() (what Chrome does for its first moments)
//   'network'  the only voices are online ones (localService false): a browser that would send the line away to be turned into sound
//   'mixed'    online voices that score higher by name ("Online (Natural)", "Google") next to the ordinary installed ones
//   'neverend' the voice starts, reports the words and never reports that it has finished
//   'refuse'   the browser refuses to speak ("not-allowed", as when sound is blocked)
async function installSpeech(page, mode) {
  await page.addInitScript((how) => {
    if (how === 'none') {
      Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true })
      Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: undefined, configurable: true })
      return
    }
    const installed = [
      { name: 'Samantha', lang: 'en-US', default: true, localService: true, voiceURI: 'Samantha' },
      { name: 'Karen', lang: 'en-AU', default: false, localService: true, voiceURI: 'Karen' },
      { name: 'Daniel', lang: 'en-GB', default: false, localService: true, voiceURI: 'Daniel' },
      { name: 'Alex', lang: 'en-US', default: false, localService: true, voiceURI: 'Alex' },
    ]
    const online = [
      { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US', default: false, localService: false, voiceURI: 'Microsoft Aria Online (Natural) - English (United States)' },
      { name: 'Microsoft Guy Online (Natural) - English (United States)', lang: 'en-US', default: false, localService: false, voiceURI: 'Microsoft Guy Online (Natural) - English (United States)' },
      { name: 'Google US English', lang: 'en-US', default: false, localService: false, voiceURI: 'Google US English' },
      { name: 'Google UK English Male', lang: 'en-GB', default: false, localService: false, voiceURI: 'Google UK English Male' },
    ]
    const voices = how === 'network' ? online : how === 'mixed' ? [...online, ...installed] : installed
    const log = { spoken: [], cancels: 0, releaseVoices: () => {} }
    const listeners = []
    let listReady = how !== 'late'
    log.releaseVoices = () => {
      listReady = true
      listeners.splice(0).forEach((fn) => { try { fn({ type: 'voiceschanged' }) } catch { /* a listener of the page */ } })
    }
    let current = null
    let timers = []
    const clearAll = () => { timers.forEach(clearTimeout); timers = [] }
    function Utterance(text) { this.text = text; this.rate = 1; this.pitch = 1; this.volume = 1; this.voice = null; this.lang = '' }
    const synth = {
      speaking: false, pending: false, paused: false,
      getVoices: () => (listReady ? voices : []),
      addEventListener(type, fn) { if (type === 'voiceschanged') listeners.push(fn) },
      removeEventListener(type, fn) { const at = listeners.indexOf(fn); if (at >= 0) listeners.splice(at, 1) },
      pause() {}, resume() {},
      cancel() {
        clearAll()
        if (current) {
          const u = current
          current = null
          synth.speaking = false
          log.cancels += 1
          setTimeout(() => { if (u.onerror) u.onerror({ error: 'canceled' }) }, 0)
        }
      },
      speak(u) {
        log.spoken.push({ text: u.text, voice: u.voice ? u.voice.name : null, local: u.voice ? u.voice.localService : null, rate: u.rate, pitch: u.pitch })
        current = u
        synth.speaking = true
        if (how === 'silent') return
        if (how === 'refuse') {
          timers.push(setTimeout(() => { current = null; synth.speaking = false; if (u.onerror) u.onerror({ error: 'not-allowed' }) }, 20))
          return
        }
        let t = 80
        timers.push(setTimeout(() => { if (u.onstart) u.onstart({}) }, t))
        for (const m of String(u.text).matchAll(/\S+/g)) {
          t += 260
          const at = m.index
          timers.push(setTimeout(() => { if (u.onboundary) u.onboundary({ name: 'word', charIndex: at }) }, t))
        }
        if (how === 'neverend') return // started, spoke every word, and never says it has finished
        timers.push(setTimeout(() => {
          if (current !== u) return
          current = null
          synth.speaking = false
          if (u.onend) u.onend({})
        }, t + 200))
      },
    }
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance, configurable: true })
    window.__speech = log
  }, mode)
}

// The shapes the mouth takes in the next `ms` milliseconds: the path of the mouth opening, read every `every` ms.
async function mouthShapes(page, ms, every = 70) {
  return page.evaluate(({ ms, every }) => new Promise((resolve) => {
    const seen = []
    const read = () => {
      const mouth = document.querySelector('[data-testid="interviewer-stage"] [data-testid="internal-interviewer-face"] [data-part="mouthInner"]')
      seen.push(mouth ? mouth.getAttribute('d') : null)
    }
    read()
    const timer = setInterval(read, every)
    setTimeout(() => { clearInterval(timer); resolve(seen) }, ms)
  }), { ms, every })
}

// Whole-face snapshots (every drawn part with all its attributes): the face is "moving" when they differ from one moment to the next.
async function faceSnapshots(page, ms, every = 200) {
  return page.evaluate(({ ms, every }) => new Promise((resolve) => {
    const seen = []
    const read = () => {
      const svg = document.querySelector('[data-testid="interviewer-stage"] [data-testid="internal-interviewer-face"] svg')
      seen.push(svg ? [...svg.querySelectorAll('[data-part]')].map((el) => `${el.getAttribute('data-part')}:${[...el.attributes].map((a) => `${a.name}=${a.value}`).join(';')}`).join('|') : '')
    }
    read()
    const timer = setInterval(read, every)
    setTimeout(() => { clearInterval(timer); resolve(seen) }, ms)
  }), { ms, every })
}
const distinctCount = (list) => new Set(list.filter((x) => x !== null && x !== '')).size

async function stageOn(page, route) {
  const { problems } = await open(page, route)
  await rejectCookies(page)
  const stage = page.getByTestId('interviewer-stage')
  await expect(stage, `${route}: the interviewer screen is on the page`).toHaveCount(1)
  await bringIntoView(page, 'interviewer-stage')
  await expect(stage.getByTestId('stage-speak'), `${route}: the button appears once the page's scripts run`).toBeVisible({ timeout: 60_000 })
  return { stage, problems, face: stage.getByTestId('internal-interviewer-face') }
}

test.describe('the interviewer screen on /video-interview (desktop)', () => {
  test.use({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height } })

  test('shows a face that moves and nine interviewers to choose from, and says what it is', async ({ page }) => {
    await installSpeech(page, 'works')
    const { stage, face, problems } = await stageOn(page, '/video-interview')

    // before anything is pressed: the first interviewer, at rest, with the line they would open with under the face (marked as an example)
    await expect.soft(face, 'the face of the first interviewer').toHaveAttribute('data-character', '1')
    await expect.soft(face, 'at rest').toHaveAttribute('data-status', 'idle')
    await expect.soft(stage, 'not speaking').toHaveAttribute('data-speaking', 'false')
    await expect.soft(stage.getByTestId('stage-name'), 'named, and said to be an AI interviewer').toHaveText(`${ROSTER[0].name} AI interviewer`)
    await expect.soft(stage.getByTestId('stage-line'), 'the line under the face is the first interviewer\'s own').toHaveText(new RegExp(`^Hi, I['’]m ${ROSTER[0].first}\\.`))
    await expect.soft(stage.getByTestId('stage-manner'), 'how this interviewer goes about it, in the roster\'s words').toHaveText(/^Warm and conversational/)
    await expect.soft(stage.getByText('Example', { exact: true }), 'the line is marked as an example').toHaveCount(1)
    await expect.soft(stage.getByTestId('stage-speak'), 'the main button offers to hear the first interviewer').toHaveText(`Hear ${ROSTER[0].first} ask a question`)
    await expect.soft(stage.getByTestId('stage-speak'), 'a button whose words change is not also a toggle that says "pressed"').not.toHaveAttribute('aria-pressed')
    await expect.soft(stage.getByTestId('stage-no-sound'), 'a browser with a speech engine shows no "cannot play speech" note').toHaveCount(0)

    // nine to choose from, each a real button with a drawn face and a name a screen reader can say
    const picker = stage.getByRole('group', { name: PICKER_LABEL })
    await expect.soft(picker.getByRole('button'), 'nine buttons in the group').toHaveCount(9)
    for (const person of ROSTER) {
      const button = stage.getByTestId(`pick-${person.id}`)
      await expect.soft(button.locator('svg'), `${person.name}: the button shows that interviewer's drawn face`).toHaveCount(1)
      await expect.soft(button, `${person.name}: named for a screen reader`).toHaveAttribute('aria-label', new RegExp(`^Hear a question from ${escapeRe(person.name)}, `))
      await expect.soft(button, `${person.name}: the first name is under the face`).toContainText(person.first)
      await expect.soft(button, `${person.name}: only the first interviewer is chosen`).toHaveAttribute('aria-pressed', person.id === 1 ? 'true' : 'false')
      const box = await button.boundingBox()
      expect.soft(box && box.width >= 44 && box.height >= 44, `${person.name}: big enough to tap (${box && Math.round(box.width)}x${box && Math.round(box.height)})`).toBe(true)
    }

    // it says what it is
    await expect.soft(stage.getByTestId('stage-caption'), 'the caption says it is a preview of drawn faces and the device voice, what a real interview uses, and that the nine come in turn').toHaveText(STAGE_CAPTION)
    await expect.soft(stage.getByRole('group', { name: /choose/i }), 'nothing says the visitor chooses who interviews them').toHaveCount(0)
    await expect.soft(stage.getByTestId('stage-status'), 'a screen reader is told nothing while nothing plays').toHaveText('')

    // the face is moving while nobody is speaking: breathing, blinking and glances change what is drawn from one moment to the next
    const moments = await faceSnapshots(page, 2600)
    expect.soft(distinctCount(moments) >= 3, `the face moves at rest (${distinctCount(moments)} different drawings in 2.6 seconds)`).toBe(true)

    expect.soft(await overflowing(page), 'nothing reaches past the screen edge').toEqual([])
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
    await stage.scrollIntoViewIfNeeded()
    await settle(page)
    await stage.screenshot({ path: path.join(SHOTS_DIR, 'interviewer-stage-idle-desktop.png') })
  })

  test('a chosen interviewer asks an example question: their face, their line on screen, a voice of the right kind, and a mouth that follows the words', async ({ page }) => {
    await installSpeech(page, 'works')
    const { stage, face, problems } = await stageOn(page, '/video-interview')
    const speak = stage.getByTestId('stage-speak')

    // a woman and a man, so the voice that is asked for is checked for both
    for (const person of [ROSTER.find((p) => p.id === 3), ROSTER.find((p) => p.id === 6)]) {
      const before = await page.evaluate(() => window.__speech.spoken.length)
      await stage.getByTestId(`pick-${person.id}`).click()
      await expect.soft(face, `${person.name}: the face changes to theirs`).toHaveAttribute('data-character', String(person.id))
      await expect.soft(stage, `${person.name}: speaking`).toHaveAttribute('data-speaking', 'true')
      await expect.soft(face, `${person.name}: the face is speaking`).toHaveAttribute('data-status', 'speaking')
      await expect.soft(stage.getByTestId('stage-name'), `${person.name}: named on the caption`).toHaveText(`${person.name} AI interviewer`)
      await expect.soft(stage.getByText('Example', { exact: true }), `${person.name}: the line is marked as an example`).toHaveCount(1)
      await expect.soft(stage.getByTestId(`pick-${person.id}`), `${person.name}: the chosen button says so`).toHaveAttribute('aria-pressed', 'true')
      await expect.soft(speak, `${person.name}: the main button turns into Stop`).toHaveText('Stop')
      await expect.soft(speak, `${person.name}: and is not a toggle that says "pressed"`).not.toHaveAttribute('aria-pressed')
      // a screen reader is told who is asking, but not handed the sentence the voice is saying
      await expect.soft(stage.getByTestId('stage-status'), `${person.name}: the screen reader status names the interviewer`).toHaveText(`${person.name} is asking an example question.`)

      const shown = squash(await stage.getByTestId('stage-line').innerText())
      expect.soft(shown, `${person.name}: the line greets by first name`).toMatch(new RegExp(`^(Hi|Hello|Hey|Good day), I['’]m ${escapeRe(person.first)}\\.`))
      expect.soft(shown.length < 160, `${person.name}: short enough to be spoken in a few seconds (${shown.length} characters)`).toBe(true)

      // the engine was handed that very line, and a voice of the interviewer's own kind (the call follows the press by a moment)
      await expect.poll(() => page.evaluate(() => window.__speech.spoken.length), { message: `${person.name}: the engine was asked to speak once`, timeout: 10_000 }).toBe(before + 1)
      const log = await page.evaluate(() => window.__speech)
      const asked = log.spoken[log.spoken.length - 1]
      expect.soft(squash(asked.text), `${person.name}: the engine speaks the line that is on the screen`).toBe(shown)
      expect.soft((person.woman ? WOMEN_VOICES : MEN_VOICES).includes(asked.voice), `${person.name}: a ${person.woman ? 'woman' : 'man'}'s voice was chosen (got ${asked.voice})`).toBe(true)

      // the mouth follows the words: many different shapes while they are spoken
      const shapes = await mouthShapes(page, 2400)
      expect.soft(distinctCount(shapes) >= 5, `${person.name}: the mouth moves while the words are spoken (${distinctCount(shapes)} different shapes in 2.4 seconds)`).toBe(true)
      if (person.id === 3) {
        await stage.scrollIntoViewIfNeeded()
        await settle(page)
        await stage.screenshot({ path: path.join(SHOTS_DIR, 'interviewer-stage-speaking-desktop.png') })
      }

      // and it ends by itself, back at rest, with the button offering the next one
      await expect.soft(face, `${person.name}: the face is back at rest when the line ends`).toHaveAttribute('data-status', 'idle', { timeout: 25_000 })
      await expect.soft(stage, `${person.name}: not speaking any more`).toHaveAttribute('data-speaking', 'false')
      await expect.soft(speak, `${person.name}: the main button offers this interviewer again`).toHaveText(`Hear ${person.first} ask a question`)
      await expect.soft(stage.getByTestId('stage-line'), `${person.name}: their line stays on the screen`).toHaveText(shown)
    }
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('Stop ends it at once, a second interviewer replaces the first, and the keyboard works', async ({ page }) => {
    await installSpeech(page, 'works')
    const { stage, face, problems } = await stageOn(page, '/video-interview')
    const speak = stage.getByTestId('stage-speak')

    // the main button starts the interviewer that is chosen, and the same button stops them
    await speak.click()
    await expect.soft(face, 'the main button makes the chosen interviewer speak').toHaveAttribute('data-status', 'speaking')
    await expect.soft(face, 'it was the first interviewer').toHaveAttribute('data-character', '1')
    await speak.click()
    await expect.soft(face, 'Stop: the face is at rest at once').toHaveAttribute('data-status', 'idle', { timeout: 3000 })
    await expect.soft(speak, 'Stop: the button offers to hear them again').toHaveText(`Hear ${ROSTER[0].first} ask a question`)
    expect.soft(await page.evaluate(() => window.__speech.cancels >= 1), 'Stop: the speech engine was told to stop').toBe(true)

    // a second pick while the first is still talking: the first one stands down and the second one speaks
    await stage.getByTestId('pick-2').click()
    await expect.soft(face).toHaveAttribute('data-character', '2')
    await stage.getByTestId('pick-5').click()
    await expect.soft(face, 'the second pick replaces the first').toHaveAttribute('data-character', '5')
    await expect.soft(stage.getByTestId('stage-name'), 'the caption follows the second pick').toHaveText(`${ROSTER[4].name} AI interviewer`)
    await expect.soft(stage.getByTestId('pick-2'), 'the first pick is no longer chosen').toHaveAttribute('aria-pressed', 'false')
    await expect.soft(stage.getByTestId('pick-5'), 'the second pick is chosen').toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => page.evaluate(() => (window.__speech.spoken[window.__speech.spoken.length - 1] || {}).text || ''), { message: 'the engine is handed the second interviewer\'s line', timeout: 10_000 }).toMatch(/I['’]m Camila\./)
    const log = await page.evaluate(() => window.__speech)
    const lastSpoken = squash(log.spoken[log.spoken.length - 1].text)
    expect.soft(lastSpoken, 'the engine\'s last line is the second interviewer\'s').toBe(squash(await stage.getByTestId('stage-line').innerText()))
    expect.soft(lastSpoken, 'and it greets as the second interviewer').toMatch(new RegExp(`I['’]m ${ROSTER[4].first}\\.`))
    expect.soft(log.cancels >= 2, `the first interviewer's voice was cut off when the second was picked (${log.cancels} stops)`).toBe(true)
    await expect.soft(face, 'the second interviewer finishes by themselves').toHaveAttribute('data-status', 'idle', { timeout: 25_000 })

    // the keyboard: focus a face, press Enter, and that interviewer speaks; Space on the main button stops them
    await stage.getByTestId('pick-4').focus()
    await page.keyboard.press('Enter')
    await expect.soft(face, 'Enter on a focused interviewer makes them speak').toHaveAttribute('data-character', '4')
    await expect.soft(face).toHaveAttribute('data-status', 'speaking')
    await speak.focus()
    await page.keyboard.press('Space')
    await expect.soft(face, 'Space on the main button stops them').toHaveAttribute('data-status', 'idle', { timeout: 3000 })
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('on a device with no speech engine the question is on the screen and the face still moves, and the page says why there is no sound', async ({ page }) => {
    await installSpeech(page, 'none')
    const { stage, face, problems } = await stageOn(page, '/video-interview')
    await expect.soft(stage.getByTestId('stage-no-sound'), 'the note says this browser cannot play speech').toBeVisible()
    await expect.soft(stage.getByTestId('stage-no-sound'), 'and what happens instead').toContainText('the face moves while you read the question')

    await stage.getByTestId('pick-7').click()
    await expect.soft(face, 'the chosen interviewer\'s face is shown').toHaveAttribute('data-character', '7')
    await expect.soft(face, 'it is speaking, in its way').toHaveAttribute('data-status', 'speaking')
    const shown = squash(await stage.getByTestId('stage-line').innerText())
    expect.soft(shown, 'the line is on the screen to be read').toMatch(/I['’]m Leila\./)
    const shapes = await mouthShapes(page, 3200)
    expect.soft(distinctCount(shapes) >= 4, `the mouth still moves, from the words alone (${distinctCount(shapes)} different shapes in 3.2 seconds)`).toBe(true)
    await expect.soft(face, 'it ends by itself').toHaveAttribute('data-status', 'idle', { timeout: 25_000 })
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('when the voice never starts, the face carries on for the length of the line and then rests', async ({ page }) => {
    await installSpeech(page, 'silent')
    const { stage, face, problems } = await stageOn(page, '/video-interview')
    const began = Date.now()
    await stage.getByTestId('stage-speak').click()
    await expect.soft(face, 'it starts as if the voice would come').toHaveAttribute('data-status', 'speaking')
    await page.waitForTimeout(2500)
    await expect.soft(face, 'two and a half seconds on, it is still going (the device is given a few seconds to start)').toHaveAttribute('data-status', 'speaking')
    await expect.soft(face, 'then it rests, and does not stay stuck "speaking"').toHaveAttribute('data-status', 'idle', { timeout: 25_000 })
    const took = Date.now() - began
    expect.soft(took >= 3500 && took <= 20_000, `it took ${Math.round(took / 1000)} seconds from the press to rest`).toBe(true)
    await expect.soft(stage.getByTestId('stage-speak'), 'the button is back to its first words').toHaveText(`Hear ${ROSTER[0].first} ask a question`)
    await expect.soft(stage.getByTestId('stage-line'), 'the line stays on the screen').toContainText(`I'm ${ROSTER[0].first}.`)
    await expect.soft(stage.getByTestId('stage-no-voice'), 'and the page says no voice played the question').toBeVisible()
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('a press that is stopped while the browser is still loading its voices is never heard afterwards', async ({ page }) => {
    await installSpeech(page, 'late')
    const { stage, face, problems } = await stageOn(page, '/video-interview')
    const speak = stage.getByTestId('stage-speak')
    await speak.click()
    await speak.click() // Stop, while the list of voices is still empty
    await expect.soft(face, 'Stop brings the face to rest').toHaveAttribute('data-status', 'idle', { timeout: 3000 })
    await expect.soft(stage.getByTestId('stage-status'), 'and the screen reader status is empty again').toHaveText('')
    await page.evaluate(() => window.__speech.releaseVoices())
    await page.waitForTimeout(1500)
    expect.soft(await page.evaluate(() => window.__speech.spoken.length), 'the voices arrived after Stop, and nothing was spoken').toBe(0)
    await expect.soft(face, 'the face stayed at rest').toHaveAttribute('data-status', 'idle')
    await expect.soft(stage, 'and nothing is speaking').toHaveAttribute('data-speaking', 'false')
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('pressing another interviewer while the voices are still loading: only the last one is heard, once', async ({ page }) => {
    await installSpeech(page, 'late')
    const { stage, face, problems } = await stageOn(page, '/video-interview')
    await stage.getByTestId('pick-1').click()
    await stage.getByTestId('pick-6').click()
    await page.evaluate(() => window.__speech.releaseVoices())
    await expect.poll(() => page.evaluate(() => window.__speech.spoken.length), { message: 'one line is spoken', timeout: 10_000 }).toBe(1)
    const asked = await page.evaluate(() => window.__speech.spoken[0])
    expect.soft(asked.text, 'it is the last interviewer\'s line, not the first one\'s').toMatch(/I['’]m Jamal\./)
    expect.soft(MEN_VOICES.includes(asked.voice), `and a man's voice was chosen for it (got ${asked.voice})`).toBe(true)
    await expect.soft(face, 'the last interviewer is the one shown').toHaveAttribute('data-character', '6')
    await page.waitForTimeout(1500)
    expect.soft(await page.evaluate(() => window.__speech.spoken.length), 'nothing else was spoken afterwards').toBe(1)
    await expect.soft(face, 'the last interviewer finishes by themselves').toHaveAttribute('data-status', 'idle', { timeout: 25_000 })
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('with only online voices on the device nothing is sent away: no voice is used, the face moves and the page says why', async ({ page }) => {
    await installSpeech(page, 'network')
    const { stage, face, problems } = await stageOn(page, '/video-interview')
    await stage.getByTestId('stage-speak').click()
    await expect.soft(face, 'the interviewer is shown speaking').toHaveAttribute('data-status', 'speaking')
    await expect.soft(stage.getByTestId('stage-no-voice'), 'the page says no voice on this device played the question').toBeVisible()
    await expect.soft(stage.getByTestId('stage-no-sound'), 'and does not claim the browser has no speech engine').toHaveCount(0)
    await expect.soft(stage.getByTestId('stage-status'), 'a screen reader gets the line itself, because no voice says it').toContainText(`I'm ${ROSTER[0].first}.`)
    const shapes = await mouthShapes(page, 2400)
    expect.soft(distinctCount(shapes) >= 4, `the mouth still moves, from the words alone (${distinctCount(shapes)} different shapes in 2.4 seconds)`).toBe(true)
    await expect.soft(face, 'it ends by itself').toHaveAttribute('data-status', 'idle', { timeout: 25_000 })
    expect.soft(await page.evaluate(() => window.__speech.spoken.length), 'the engine was never handed the line (an online voice would have sent it away)').toBe(0)
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('online voices that score higher by name never win over a voice installed on the device', async ({ page }) => {
    await installSpeech(page, 'mixed')
    const { stage, problems } = await stageOn(page, '/video-interview')
    const installed = ['Samantha', 'Karen', 'Daniel', 'Alex']
    for (const person of ROSTER) {
      const before = await page.evaluate(() => window.__speech.spoken.length)
      await stage.getByTestId(`pick-${person.id}`).click()
      await expect.poll(() => page.evaluate(() => window.__speech.spoken.length), { message: `${person.name}: the engine was asked to speak`, timeout: 10_000 }).toBe(before + 1)
      const asked = await page.evaluate(() => window.__speech.spoken[window.__speech.spoken.length - 1])
      expect.soft(asked.local === true && installed.includes(asked.voice), `${person.name}: spoken with a voice installed on the device (got ${asked.voice}, local: ${asked.local})`).toBe(true)
      expect.soft((person.woman ? WOMEN_VOICES : MEN_VOICES).includes(asked.voice), `${person.name}: and of the right kind (${asked.voice})`).toBe(true)
    }
    await stage.getByTestId('stage-speak').click() // Stop
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('a voice that starts and never says it has finished is stopped, so Stop does not stay on the screen', async ({ page }) => {
    await installSpeech(page, 'neverend')
    const { stage, face, problems } = await stageOn(page, '/video-interview')
    await stage.getByTestId('stage-speak').click()
    await expect.soft(face, 'it starts').toHaveAttribute('data-status', 'speaking')
    // The first interviewer's line is about 19 words; the page stops waiting after twice the expected time plus four seconds (about 20 seconds).
    await expect.soft(face, 'it rests by itself in the end').toHaveAttribute('data-status', 'idle', { timeout: 45_000 })
    await expect.soft(stage.getByTestId('stage-speak'), 'and the button is back to its first words').toHaveText(`Hear ${ROSTER[0].first} ask a question`)
    expect.soft(await page.evaluate(() => window.__speech.cancels >= 1), 'the speech engine was told to stop').toBe(true)
    await expect.soft(stage.getByTestId('stage-no-voice'), 'a voice that did speak does not trigger the "no voice" note').toHaveCount(0)
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('when the browser refuses to speak the face still moves, and the page says no voice played', async ({ page }) => {
    await installSpeech(page, 'refuse')
    const { stage, face, problems } = await stageOn(page, '/video-interview')
    await stage.getByTestId('stage-speak').click()
    await expect.soft(face, 'the interviewer is shown speaking').toHaveAttribute('data-status', 'speaking')
    await expect.soft(stage.getByTestId('stage-no-voice'), 'the page says no voice played the question').toBeVisible()
    const shapes = await mouthShapes(page, 2400)
    expect.soft(distinctCount(shapes) >= 4, `the mouth still moves (${distinctCount(shapes)} different shapes in 2.4 seconds)`).toBe(true)
    await expect.soft(face, 'it ends by itself').toHaveAttribute('data-status', 'idle', { timeout: 25_000 })
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('a screen reader is told who is asking, and the sentence itself is on the screen, not in a live region', async ({ page }) => {
    await installSpeech(page, 'works')
    const { stage, face } = await stageOn(page, '/video-interview')
    const LIVE = '[aria-live], [role="status"], [role="alert"], [role="log"]'
    await expect.soft(stage.locator(LIVE), 'the only live region is the status line').toHaveCount(1)
    await expect.soft(stage.locator(`:is(${LIVE}) [data-testid="stage-line"], [data-testid="stage-line"] :is(${LIVE})`), 'the question text is not inside a live region').toHaveCount(0)
    await expect.soft(stage.getByTestId('stage-status'), 'and the live region is the status line').toHaveAttribute('role', 'status')
    await expect.soft(stage.getByTestId('stage-status'), 'empty while nothing plays').toHaveText('')
    await stage.getByTestId('pick-3').click()
    await expect.soft(face).toHaveAttribute('data-status', 'speaking')
    const status = squash((await stage.getByTestId('stage-status').textContent()) || '')
    const shown = squash(await stage.getByTestId('stage-line').innerText())
    expect.soft(status, 'it names the interviewer').toBe(`${ROSTER[2].name} is asking an example question.`)
    expect.soft(status.includes(shown), 'and does not repeat the question the voice is saying').toBe(false)
    await expect.soft(face, 'it ends by itself').toHaveAttribute('data-status', 'idle', { timeout: 25_000 })
    await expect.soft(stage.getByTestId('stage-status'), 'and is empty again').toHaveText('')
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Small phones: the buttons stay inside their card, and nothing moves when another interviewer is chosen
// ---------------------------------------------------------------------------------------------------------------------
// A card is only about 214 px wide inside the padding of a 320 px screen. The checks that compare with the screen edge pass long before the
// buttons fit their CARD, so these compare each button with the card it sits in, and each name with its button.
async function documentTops(locator) {
  return locator.evaluate((el) => Math.round((el.getBoundingClientRect().top + window.scrollY) * 10) / 10)
}

for (const width of [414, 390, 375, 360, 340, 320]) {
  test(`the buttons stay inside the card, and choosing another interviewer does not move them @ ${width}px`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ viewport: { width, height: 800 }, baseURL })
    try {
      const page = await context.newPage()
      await installSpeech(page, 'works')
      const { stage, problems } = await stageOn(page, '/video-interview')
      const card = stage.locator(':scope > div').first()
      const cardBox = await card.boundingBox()
      expect.soft(cardBox && cardBox.x >= 0 && cardBox.x + cardBox.width <= width + 1, `${width}px: the card sits inside the screen`).toBe(true)
      for (const person of ROSTER) {
        const button = stage.getByTestId(`pick-${person.id}`)
        const b = await button.boundingBox()
        const portrait = await button.locator('span').first().boundingBox()
        const label = await button.locator('span').last().boundingBox()
        expect.soft(b && cardBox && b.x >= cardBox.x && b.x + b.width <= cardBox.x + cardBox.width, `${width}px: ${person.name}'s button is inside its card (button ${b && Math.round(b.x)}..${b && Math.round(b.x + b.width)}, card ${cardBox && Math.round(cardBox.x)}..${cardBox && Math.round(cardBox.x + cardBox.width)})`).toBe(true)
        expect.soft(portrait && portrait.width >= 34, `${width}px: ${person.name}'s portrait is big enough to see and tap (${portrait && Math.round(portrait.width)}px)`).toBe(true)
        expect.soft(label && b && label.x >= b.x - 1 && label.x + label.width <= b.x + b.width + 1, `${width}px: ${person.name}'s name is not cut off (name ${label && Math.round(label.width)}px in a ${b && Math.round(b.width)}px button)`).toBe(true)
      }
      // choosing each interviewer in turn: the lines differ in length, and the buttons stay where they are
      const tops = []
      for (const person of ROSTER) {
        await stage.getByTestId(`pick-${person.id}`).click()
        await expect(stage.getByTestId('stage-name')).toContainText(person.name)
        tops.push([await documentTops(stage.getByTestId('stage-speak')), await documentTops(stage.getByTestId('pick-1'))])
      }
      await stage.getByTestId('stage-speak').click() // Stop: the label goes back to "Hear ... ask a question", which must not move anything either
      await expect(stage.getByTestId('stage-speak')).toContainText('ask a question')
      tops.push([await documentTops(stage.getByTestId('stage-speak')), await documentTops(stage.getByTestId('pick-1'))])
      const spread = (i) => Math.max(...tops.map((t) => t[i])) - Math.min(...tops.map((t) => t[i]))
      expect.soft(spread(0) <= 1.5 && spread(1) <= 1.5, `${width}px: the main button and the first portrait stay put through all nine, speaking and at rest (moved ${spread(0)}px and ${spread(1)}px)`).toBe(true)
      expect.soft(await overflowing(page), `${width}px: nothing reaches past the screen edge`).toEqual([])
      expect.soft(problems, `${width}px: no uncaught error and no console error`).toEqual([])
      if (width === 320 || width === 360) {
        await stage.scrollIntoViewIfNeeded()
        await settle(page)
        await stage.screenshot({ path: path.join(SHOTS_DIR, `interviewer-stage-${width}.png`) })
      }
    } finally {
      await context.close()
    }
  })
}

for (const width of [414, 390, 360, 340, 320]) {
  test(`the home scene: buttons inside the scene, and choosing another interviewer does not move them @ ${width}px`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ viewport: { width, height: 800 }, baseURL })
    try {
      const page = await context.newPage()
      await installSpeech(page, 'works')
      const { problems } = await open(page, '/')
      await rejectCookies(page)
      const interviewer = page.locator('#s7').getByTestId('home-interviewer')
      await bringIntoView(page, 'home-interviewer')
      await expect(interviewer.getByTestId('stage-speak')).toBeVisible({ timeout: 60_000 })
      const rootBox = await interviewer.boundingBox()
      expect.soft(rootBox && rootBox.x >= 0 && rootBox.x + rootBox.width <= width + 1, `${width}px: the scene sits inside the screen`).toBe(true)
      for (const person of ROSTER) {
        const b = await interviewer.getByTestId(`pick-${person.id}`).boundingBox()
        expect.soft(b && b.x >= 0 && b.x + b.width <= width + 1 && rootBox && b.x >= rootBox.x - 1 && b.x + b.width <= rootBox.x + rootBox.width + 1, `${width}px: ${person.name}'s button is inside the scene and the screen (${b && Math.round(b.x)}..${b && Math.round(b.x + b.width)})`).toBe(true)
      }
      const tops = []
      for (const person of ROSTER) {
        await interviewer.getByTestId(`pick-${person.id}`).click()
        await expect(interviewer.getByTestId('stage-name')).toContainText(person.name)
        tops.push([await documentTops(interviewer.getByTestId('stage-speak')), await documentTops(interviewer.getByTestId('pick-1'))])
      }
      await interviewer.getByTestId('stage-speak').click() // Stop: the label goes back to "Hear ... ask a question", which must not move anything either
      await expect(interviewer.getByTestId('stage-speak')).toContainText('ask a question')
      tops.push([await documentTops(interviewer.getByTestId('stage-speak')), await documentTops(interviewer.getByTestId('pick-1'))])
      const spread = (i) => Math.max(...tops.map((t) => t[i])) - Math.min(...tops.map((t) => t[i]))
      expect.soft(spread(0) <= 1.5 && spread(1) <= 1.5, `${width}px: the main button and the first portrait stay put through all nine, speaking and at rest (moved ${spread(0)}px and ${spread(1)}px)`).toBe(true)
      expect.soft(await overflowing(page), `${width}px: nothing reaches past the screen edge`).toEqual([])
      expect.soft(problems, `${width}px: no uncaught error and no console error`).toEqual([])
    } finally {
      await context.close()
    }
  })
}

test('with reduced motion the bars of the home scene hold still while a question is asked, and without it they move', async ({ browser, baseURL }) => {
  const heights = (page) => page.evaluate(() => [...document.querySelectorAll('[data-testid="home-bars"] > div')].map((el) => Math.round(el.getBoundingClientRect().height * 10) / 10))
  const moved = async (reducedMotion) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, baseURL, reducedMotion })
    try {
      const page = await context.newPage()
      await installSpeech(page, 'works')
      const { problems } = await open(page, '/')
      await rejectCookies(page)
      const interviewer = page.locator('#s7').getByTestId('home-interviewer')
      await bringIntoView(page, 'home-interviewer')
      await interviewer.getByTestId('stage-speak').click()
      await expect(interviewer).toHaveAttribute('data-speaking', 'true')
      await page.waitForTimeout(500)
      const seen = []
      for (let i = 0; i < 6; i += 1) { seen.push(JSON.stringify(await heights(page))); await page.waitForTimeout(170) }
      await interviewer.getByTestId('stage-speak').click() // Stop
      await expect(interviewer).toHaveAttribute('data-speaking', 'false')
      // Once the line has stopped the bars settle and stay settled. A repeat left running after the stop would keep them going for ever.
      await page.waitForTimeout(2200)
      const idle = []
      for (let i = 0; i < 5; i += 1) { idle.push(JSON.stringify(await heights(page))); await page.waitForTimeout(170) }
      return { distinct: new Set(seen).size, idleDistinct: new Set(idle).size, idleHeights: JSON.parse(idle[0]), problems }
    } finally {
      await context.close()
    }
  }
  const normal = await moved('no-preference')
  const reduced = await moved('reduce')
  expect.soft(normal.distinct >= 3, 'normally the bars change from one moment to the next').toBe(true)
  expect.soft(reduced.distinct, 'with reduced motion they hold still').toBe(1)
  expect.soft(normal.idleDistinct, 'normally, after Stop the bars settle and hold still (they do not keep moving)').toBe(1)
  expect.soft(reduced.idleDistinct, 'with reduced motion, after Stop they hold still too').toBe(1)
  expect.soft(normal.idleHeights.length === 28 && normal.idleHeights.every((h) => h === 5), `after Stop every bar is back to its resting height (${normal.idleHeights.join(', ')})`).toBe(true)
  // The page must be drawn the same on the server and in the browser whatever the setting: the video tile used to start from a state that
  // depended on it, and React reported the difference as an error (a hydration mismatch) only for visitors who had asked for less motion.
  expect.soft(normal.problems, 'normal motion: no uncaught error and no console error').toEqual([])
  expect.soft(reduced.problems, 'reduced motion: no uncaught error and no console error (the page is drawn the same on the server and in the browser)').toEqual([])
})

test.describe('the interviewer screen on a phone and a tablet', () => {
  for (const vp of [VIEWPORTS[2], VIEWPORTS[1]]) {
    test(`fits the screen at ${vp.name} width, with every interviewer within reach`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, baseURL, hasTouch: vp.name === 'phone', isMobile: vp.name === 'phone' })
      try {
        const page = await context.newPage()
        await installSpeech(page, 'works')
        const { stage, face, problems } = await stageOn(page, '/video-interview')
        const box = await stage.boundingBox()
        expect.soft(box && box.x >= 0 && box.x + box.width <= vp.width + 1, `${vp.name}: the screen sits inside the screen edge (x ${box && Math.round(box.x)}, width ${box && Math.round(box.width)})`).toBe(true)
        for (const person of ROSTER) {
          const button = stage.getByTestId(`pick-${person.id}`)
          const b = await button.boundingBox()
          expect.soft(b && b.x >= 0 && b.x + b.width <= vp.width + 1 && b.width >= 44 && b.height >= 44, `${vp.name}: ${person.name}'s button is inside the screen and big enough to tap (${b && Math.round(b.x)}..${b && Math.round(b.x + b.width)}, ${b && Math.round(b.width)}x${b && Math.round(b.height)})`).toBe(true)
        }
        // a tap on a face (not a click) does what a click does
        // a real tap on the phone (the context has touch); the tablet context has none, so a click stands in there
        if (vp.name === 'phone') await stage.getByTestId('pick-9').tap()
        else await stage.getByTestId('pick-9').click()
        await expect.soft(face, `${vp.name}: tapping an interviewer shows them`).toHaveAttribute('data-character', '9')
        await expect.soft(face, `${vp.name}: and they speak`).toHaveAttribute('data-status', 'speaking')
        await expect.soft(stage.getByTestId('stage-line'), `${vp.name}: the line is on the screen`).toContainText(`I'm ${ROSTER[8].first}.`)
        await page.waitForTimeout(1200)
        await stage.scrollIntoViewIfNeeded()
        await settle(page)
        await stage.screenshot({ path: path.join(SHOTS_DIR, `interviewer-stage-speaking-${vp.name}.png`) })
        expect.soft(await overflowing(page), `${vp.name}: nothing reaches past the screen edge`).toEqual([])
        expect.soft(problems, `${vp.name}: no uncaught error and no console error`).toEqual([])
      } finally {
        await context.close()
      }
    })
  }
})

test.describe('the interviewer screen on /pricing (desktop)', () => {
  test.use({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height } })

  test('is in the video interview section, and a press makes an interviewer speak', async ({ page }) => {
    await installSpeech(page, 'works')
    const { stage, face, problems } = await stageOn(page, '/pricing')
    await expect.soft(page.locator('#video-interview').getByTestId('interviewer-stage'), 'it sits in the video interview section').toHaveCount(1)
    await expect.soft(page.getByTestId('interviewer-stage'), 'there is one of them on the page').toHaveCount(1)
    await expect.soft(stage.getByTestId('pick-1').locator('svg'), 'nine faces to choose from, as on the video interview page').toHaveCount(1)
    await expect.soft(stage.getByRole('group', { name: PICKER_LABEL }).getByRole('button'), 'nine buttons').toHaveCount(9)
    await stage.getByTestId('pick-8').click()
    await expect.soft(face, 'the chosen interviewer is shown').toHaveAttribute('data-character', '8')
    await expect.soft(face, 'and speaks').toHaveAttribute('data-status', 'speaking')
    await expect.soft(stage.getByTestId('stage-caption'), 'the caption says it is a preview').toHaveText(STAGE_CAPTION)
    await expect.soft(face, 'the line ends by itself').toHaveAttribute('data-status', 'idle', { timeout: 25_000 })
    expect.soft(await overflowing(page), 'nothing reaches past the screen edge').toEqual([])
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
    await stage.scrollIntoViewIfNeeded()
    await settle(page)
    await stage.screenshot({ path: path.join(SHOTS_DIR, 'interviewer-stage-pricing-desktop.png') })
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// The live screens are fetched when the visitor gets near them, and the page does not change size when they arrive
// ---------------------------------------------------------------------------------------------------------------------
// The moving face, the nine portraits and the voice are a large piece of code that nobody needs until they reach the screen. So each page
// first shows the same screen at rest (the first interviewer, still, with the line and the caption in the page's own HTML) and fetches the
// live one only when the visitor scrolls within a screenful or so of it (packages/seo/LazyInterviewerStage.jsx and LazyHomeInterviewer.jsx).
// `next dev` (what the harness runs) names the file of such a piece after its module, which lets these tests see whether it was asked for,
// hold it back, or refuse it; a production build hashes the names, so the three tests that do that need the harness's server. The buttons
// (which only the live screen has) are what tell in every case.
const FIRST_INITIALS = ROSTER[0].name.split(/\s+/).map((part) => part.charAt(0)).join('').slice(0, 2)
const LIVE_SCREENS = [
  { route: '/pricing', name: 'the Pricing page', testid: 'interviewer-stage', piece: /_seo_InterviewerStage_jsx/, caption: STAGE_CAPTION },
  { route: '/', name: 'the home page', testid: 'home-interviewer', piece: /_seo_HomeInterviewer_jsx/, caption: HOME_CAPTION },
]

// How far a screen is below the bottom edge of the window right now (negative: part of it is inside the window).
const belowFold = (view) => view.evaluate((el) => Math.round(el.getBoundingClientRect().top - window.innerHeight))

// Where things are: the size of the screen, the height of the whole page, and where the name, the line and the caption sit inside the screen.
async function measure(page, view) {
  return view.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const inside = (id) => {
      const part = el.querySelector(`[data-testid="${id}"]`)
      return part ? Math.round((part.getBoundingClientRect().top - r.top) * 10) / 10 : null
    }
    return { width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10, page: document.documentElement.scrollHeight, name: inside('stage-name'), line: inside('stage-line'), manner: inside('stage-manner'), caption: inside('stage-caption') }
  })
}

test.describe('the live interviewer screens are fetched when the visitor gets near', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  for (const screen of LIVE_SCREENS) {
    test(`${screen.name}: a resting screen first, the live one only once the visitor is near, and before they can see it`, async ({ page }) => {
      await installSpeech(page, 'works')
      const fetched = []
      page.on('request', (request) => { if (/\/_next\/static\/chunks\//.test(request.url())) fetched.push(request.url()) })
      const { problems } = await open(page, screen.route)
      await rejectCookies(page)
      const view = page.getByTestId(screen.testid)
      await expect(view, `${screen.name}: the screen is on the page`).toHaveCount(1)
      const gap = await belowFold(view)
      expect(gap, `${screen.name}: the screen starts well below the first window (${gap}px below its bottom edge)`).toBeGreaterThan(900)
      await page.waitForTimeout(3000) // time enough for anything that was going to load to have loaded

      // at rest: the first interviewer, the line and the caption, and nothing that needs scripts
      await expect.soft(view.getByTestId('stage-name'), `${screen.name}: the first interviewer is named and called an AI interviewer`).toHaveText(`${ROSTER[0].name} AI interviewer`)
      await expect.soft(view.getByTestId('stage-line'), `${screen.name}: their line is on the screen`).toContainText(`I'm ${ROSTER[0].first}.`)
      await expect.soft(view.getByTestId('stage-caption'), `${screen.name}: the caption says it is a preview`).toHaveText(screen.caption)
      await expect.soft(view.getByTestId('stage-speak'), `${screen.name}: no button yet (the live screen has not been loaded)`).toHaveCount(0)
      await expect.soft(view.getByRole('group', { name: PICKER_LABEL }), `${screen.name}: no portraits yet`).toHaveCount(0)
      await expect.soft(view.getByTestId('internal-interviewer-face'), `${screen.name}: no moving face yet`).toHaveCount(0)
      if (screen.route === '/pricing') await expect.soft(view.getByTestId('stage-face-still').locator('svg'), `${screen.name}: the first interviewer's face is drawn, still`).toHaveCount(1)
      else await expect.soft(view.getByText(FIRST_INITIALS, { exact: true }), `${screen.name}: the first interviewer is on a plain tile until the live scene is there`).toHaveCount(1)
      expect.soft(fetched.filter((url) => screen.piece.test(url)), `${screen.name}: the file of the live screen has not been asked for`).toEqual([])

      // about to be reached is enough: with the screen still out of sight (450px below the window) the live one has already loaded
      await page.evaluate((by) => window.scrollBy(0, by), gap - 450)
      await expect(view.getByTestId('stage-speak'), `${screen.name}: the live screen loads when the visitor is a little way off`).toBeAttached({ timeout: 60_000 })
      expect.soft(await belowFold(view) > 0, `${screen.name}: and it is still out of sight, so nobody sees it arrive`).toBe(true)
      const asked = fetched.filter((url) => screen.piece.test(url))
      expect.soft(asked.length >= 1, `${screen.name}: its file was asked for now (seen: ${asked.length})`).toBe(true)

      // reached: the screen is alive
      await bringIntoView(page, screen.testid)
      await expect.soft(view.getByTestId('stage-speak'), `${screen.name}: the button is there`).toBeVisible()
      await expect.soft(view.getByRole('group', { name: PICKER_LABEL }).getByRole('button'), `${screen.name}: nine interviewers to hear`).toHaveCount(9)
      await expect.soft(view.getByTestId('internal-interviewer-face'), `${screen.name}: the first interviewer's face moves`).toHaveAttribute('data-character', '1')
      await expect.soft(view.getByTestId('stage-name'), `${screen.name}: still the same interviewer`).toHaveText(`${ROSTER[0].name} AI interviewer`)
      expect.soft(problems, `${screen.name}: no uncaught error and no console error`).toEqual([])
    })

    test(`${screen.name}: a slow download leaves the resting screen on the page until the live one is ready`, async ({ page }) => {
      await installSpeech(page, 'works')
      let held = 0
      await page.route((url) => screen.piece.test(url.href), async (route) => {
        held += 1
        await new Promise((resolve) => setTimeout(resolve, 4000))
        await route.continue().catch(() => {})
      })
      const { problems } = await open(page, screen.route)
      await rejectCookies(page)
      const view = page.getByTestId(screen.testid)
      await expect(view).toHaveCount(1)
      await bringIntoView(page, screen.testid)
      await page.waitForTimeout(1500)
      expect.soft(held >= 1, `${screen.name}: the live screen was asked for (held: ${held})`).toBe(true)
      await expect.soft(view.getByTestId('stage-name'), `${screen.name}: while it downloads, the first interviewer is still on the screen`).toHaveText(`${ROSTER[0].name} AI interviewer`)
      await expect.soft(view.getByTestId('stage-line'), `${screen.name}: ... with their line`).toContainText(`I'm ${ROSTER[0].first}.`)
      await expect.soft(view.getByTestId('stage-speak'), `${screen.name}: ... and no button that would do nothing`).toHaveCount(0)
      await expect(view.getByTestId('stage-speak'), `${screen.name}: when it has arrived the buttons appear`).toBeVisible({ timeout: 60_000 })
      expect.soft(problems, `${screen.name}: no uncaught error and no console error`).toEqual([])
    })

    test(`${screen.name}: if the live screen cannot be downloaded the resting one stays and the page carries on`, async ({ page }) => {
      await installSpeech(page, 'works')
      const refused = []
      await page.route((url) => screen.piece.test(url.href), (route) => { refused.push(route.request().url()); return route.abort() })
      const { problems } = await open(page, screen.route)
      await rejectCookies(page)
      const view = page.getByTestId(screen.testid)
      await expect(view).toHaveCount(1)
      await bringIntoView(page, screen.testid)
      await page.waitForTimeout(4000)
      expect.soft(refused.length >= 1, `${screen.name}: the live screen was asked for, and refused (${refused.length})`).toBe(true)
      await expect.soft(view.getByTestId('stage-name'), `${screen.name}: the first interviewer stays on the screen`).toHaveText(`${ROSTER[0].name} AI interviewer`)
      await expect.soft(view.getByTestId('stage-line'), `${screen.name}: ... with their line`).toContainText(`I'm ${ROSTER[0].first}.`)
      await expect.soft(view.getByTestId('stage-caption'), `${screen.name}: ... and the caption`).toHaveText(screen.caption)
      await expect.soft(view.getByTestId('stage-speak'), `${screen.name}: no button that would do nothing`).toHaveCount(0)
      await expect.soft(page.locator('h1').first(), `${screen.name}: the rest of the page is untouched`).toBeVisible()
      expect.soft(problems.filter((p) => p.startsWith('uncaught')), `${screen.name}: nothing went uncaught`).toEqual([])
      expect.soft(await overflowing(page), `${screen.name}: nothing reaches past the screen edge`).toEqual([])
    })
  }

  test('once the screen is scrolled out of sight a spoken line stops and the live face gives way to a still drawing; back in sight it moves again', async ({ page }) => {
    await installSpeech(page, 'works')
    const { stage, face, problems } = await stageOn(page, '/video-interview')
    await stage.getByTestId('stage-speak').click()
    await expect(face, 'the first interviewer is speaking').toHaveAttribute('data-status', 'speaking')
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect(stage, 'the line stops when the screen has left the window').toHaveAttribute('data-speaking', 'false', { timeout: 10_000 })
    expect.soft(await page.evaluate(() => window.__speech.cancels >= 1), 'the speech engine was told to stop').toBe(true)
    await expect.soft(stage.getByTestId('internal-interviewer-face'), 'out of sight, the live face is replaced by a still drawing of the same face').toHaveCount(0)
    await page.evaluate(() => window.scrollTo(0, 0))
    await stage.scrollIntoViewIfNeeded()
    await expect.soft(stage.getByTestId('internal-interviewer-face'), 'back in sight the face moves again').toHaveCount(1)
    await expect.soft(stage.getByTestId('internal-interviewer-face'), 'and is at rest, with nothing playing').toHaveAttribute('data-status', 'idle')
    await expect.soft(stage.getByTestId('stage-speak'), 'and the button offers the interviewer again').toHaveText(`Hear ${ROSTER[0].first} ask a question`)
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })
})

for (const width of [1280, 768, 390, 360, 320]) {
  for (const screen of LIVE_SCREENS) {
    test(`${screen.name}: the live screen takes the resting screen's place without changing its size or moving anything @ ${width}px`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ viewport: { width, height: 800 }, baseURL })
      try {
        const page = await context.newPage()
        await installSpeech(page, 'works')
        const { problems } = await open(page, screen.route)
        await rejectCookies(page)
        const view = page.getByTestId(screen.testid)
        await expect(view).toHaveCount(1)
        const gap = await belowFold(view)
        expect(gap, `${width}px: the screen starts well below the first window (${gap}px below its bottom edge)`).toBeGreaterThan(900)
        await page.waitForTimeout(2500)
        await expect(view.getByTestId('stage-speak'), `${width}px: at rest, with no buttons`).toHaveCount(0)
        const before = await measure(page, view)
        // a picture of the resting screen, taken without scrolling to it (a full-page picture does not move the window)
        const box = await view.evaluate((el) => { const r = el.getBoundingClientRect(); return { x: Math.max(0, r.left + window.scrollX), y: r.top + window.scrollY, width: r.width, height: r.height } })
        await page.screenshot({ path: path.join(SHOTS_DIR, `${screen.testid}-at-rest-${width}.png`), fullPage: true, clip: box })

        await bringIntoView(page, screen.testid)
        await expect(view.getByTestId('stage-speak'), `${width}px: the live screen arrives`).toBeVisible({ timeout: 60_000 })
        await settle(page)
        await page.waitForTimeout(1200) // the home scene's pieces slide in
        const after = await measure(page, view)
        const near = (a, b, slack) => a !== null && b !== null && Math.abs(a - b) <= slack
        expect.soft(near(before.width, after.width, 1), `${width}px: same width (${before.width} then ${after.width})`).toBe(true)
        expect.soft(near(before.height, after.height, 1), `${width}px: same height (${before.height} then ${after.height})`).toBe(true)
        // (the home page keeps growing and shrinking by a few pixels on its own while its other parts settle, with or without this screen, so
        // its whole height says nothing about the screen; the size of the screen and where its parts sit are what is compared there)
        if (screen.route === '/pricing') expect.soft(near(before.page, after.page, 2), `${width}px: the page is as tall as before (${before.page} then ${after.page})`).toBe(true)
        for (const part of ['name', 'line', 'manner', 'caption']) {
          expect.soft(near(before[part], after[part], 1), `${width}px: the ${part} sits in the same place inside the screen (${before[part]} then ${after[part]})`).toBe(true)
        }
        expect.soft(await overflowing(page), `${width}px: nothing reaches past the screen edge`).toEqual([])
        expect.soft(problems, `${width}px: no uncaught error and no console error`).toEqual([])
        if (width === 320 || width === 1280) await page.screenshot({ path: path.join(SHOTS_DIR, `${screen.testid}-live-${width}.png`), fullPage: true, clip: box })
      } finally {
        await context.close()
      }
    })
  }
}

test('the home page without JavaScript still shows the first interviewer, their line and the caption, and no button', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height }, baseURL })
  try {
    const warm = await context.request.get(new URL('/', baseURL).toString(), { timeout: 200_000 })
    expect(warm.status(), 'the warm-up request').toBe(200)
    await warm.body()
    const page = await context.newPage()
    await page.goto('/', { waitUntil: 'load', timeout: 200_000 })
    const scene = page.locator('#s7').getByTestId('home-interviewer')
    await expect.soft(scene, 'without JavaScript: the interviewer is in the video scene').toHaveCount(1)
    await expect.soft(scene.getByTestId('stage-name'), 'without JavaScript: the interviewer is named and called an AI interviewer').toHaveText(`${ROSTER[0].name} AI interviewer`)
    await expect.soft(scene.getByTestId('stage-line'), 'without JavaScript: their line is on the page').toContainText(`I'm ${ROSTER[0].first}.`)
    await expect.soft(scene.getByTestId('stage-caption'), 'without JavaScript: the caption says it is a preview').toHaveText(HOME_CAPTION)
    await expect.soft(scene.getByTestId('stage-speak'), 'without JavaScript: no button that would do nothing').toHaveCount(0)
  } finally {
    await context.close()
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// The home page
// ---------------------------------------------------------------------------------------------------------------------

for (const vp of WIDE_AND_PHONE) {
  test.describe(`home page: the video interview section @ ${vp.name} ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test('says what the interview is, shows the plans that include it and leads on', async ({ page }) => {
      const where = `/ @ ${vp.name}`
      await installSpeech(page, 'works')
      const { response, problems } = await open(page, '/')
      await rejectCookies(page)
      expect.soft(response && response.status(), `${where}: HTTP status`).toBe(200)

      const scene = page.locator('#s7')
      await expect(scene, `${where}: the video interview section is on the page`).toHaveCount(1)
      await scene.scrollIntoViewIfNeeded()
      await expect.soft(scene.getByRole('heading', { name: /Rehearse on camera until the real thing feels easier/ }), `${where}: the heading`).toBeVisible()
      await expect.soft(scene, `${where}: it says a live AI interviewer asks, listens and follows up`).toContainText(/live AI interviewer asks the question, listens and follows up/)
      await expect.soft(scene, `${where}: it says the camera is a choice (voice only or text)`).toContainText(/by voice only or as text/)
      await expect.soft(scene.getByText('Example conversation'), `${where}: the conversation is labelled as an example`).toBeVisible()
      await expect.soft(scene.getByText('Example report scores'), `${where}: the example scores are labelled as an example`).toBeVisible()
      expect.soft(squash(await scene.innerText()).match(/\bpanel\b|live call|guarantee/i), `${where}: no "panel", "live call" or "guarantee" in the section`).toBeNull()
      // the report's categories are the real ones
      await expect.soft(scene, `${where}: the example scores use categories of the real report`).toContainText(/STAR/)
      await expect.soft(scene, `${where}: ... and the others`).toContainText(/Structure/)

      // the plans that include a video interview, with their numbers from the catalog
      const chips = scene.getByRole('list', { name: 'Video interviews in each plan' }).locator('> li')
      await expect.soft(chips, `${where}: one chip for each plan that includes a video interview`).toHaveCount(WITH_VIDEO.length)
      const said = (await chips.allInnerTexts()).map(squash)
      expect.soft(said, `${where}: the chips say what the catalog gives each plan`).toEqual(WITH_VIDEO.map((p) => `${p.name} · ${allowance(p)}`))
      const freeLine = FREE_HAS_VIDEO ? 'The Free plan includes one too.' : 'The Free plan does not include one.'
      await expect.soft(scene, `${where}: says whether the Free plan includes one`).toContainText(`${freeLine} An extra video interview is ${formatInr(VOICE_PACK.price_paise)} on any plan.`)
      // the prices are not offered as something to buy today while no payment key is set
      await expect.soft(scene.getByTestId('home-payments-note'), `${where}: "Payments are opening soon" stands beside the prices exactly when no payment key is set`).toHaveCount(PAYMENTS_OFF ? 1 : 0)
      if (PAYMENTS_OFF) await expect.soft(scene.getByTestId('home-payments-note'), `${where}: and says what cannot be bought yet`).toHaveText(PAYMENTS_SOON_NOTE)

      // the buttons
      await expect.soft(scene.getByRole('link', { name: 'Start free' }), `${where}: Start free leads to sign-up`).toHaveAttribute('href', '/sign-up')
      await expect.soft(scene.getByRole('link', { name: 'How a video interview works' }), `${where}: leads to the page about the video interview`).toHaveAttribute('href', '/video-interview')
      await expect.soft(scene.getByRole('link', { name: 'See the plans' }), `${where}: leads to the plans`).toHaveAttribute('href', '/pricing#video-interview')

      // the line about the Free plan comes before the Start free button, so the button never stands alone
      const noteBeforeButton = await scene.evaluate((el) => {
        const note = [...el.querySelectorAll('p')].find((p) => /The Free plan (does not include|includes)/.test(p.textContent || ''))
        const button = [...el.querySelectorAll('a')].find((a) => (a.textContent || '').trim() === 'Start free')
        return note && button ? Boolean(note.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING) : null
      })
      expect.soft(noteBeforeButton, `${where}: the line about the Free plan comes before the Start free button`).toBe(true)

      // the interviewer is a moving face with nine to choose from; the button makes the chosen one ask an example question, and Stop ends it
      const interviewer = scene.getByTestId('home-interviewer')
      await expect.soft(interviewer, `${where}: the interviewer stands in the middle of the scene (the purple orb is gone)`).toHaveCount(1)
      await expect.soft(scene.getByText('See the interviewer listen'), `${where}: nothing is left of the old orb button`).toHaveCount(0)
      // the scene is a resting picture until the visitor gets near it; being near is what loads the moving one
      await bringIntoView(page, 'home-interviewer')
      await expect(interviewer.getByTestId('stage-speak'), `${where}: the buttons appear once the live scene has loaded`).toBeVisible({ timeout: 60_000 })
      const face = interviewer.getByTestId('internal-interviewer-face')
      await expect.soft(face, `${where}: the first interviewer's face is drawn`).toHaveAttribute('data-character', '1')
      await expect.soft(face, `${where}: and at rest`).toHaveAttribute('data-status', 'idle')
      await expect.soft(interviewer.getByTestId('stage-name'), `${where}: named, and called an AI interviewer`).toHaveText(`${ROSTER[0].name} AI interviewer`)
      const speak = interviewer.getByTestId('stage-speak')
      await expect.soft(speak, `${where}: the button offers to hear the first interviewer`).toHaveText(`Hear ${ROSTER[0].first} ask a question`)
      await expect.soft(interviewer.getByRole('group', { name: PICKER_LABEL }).getByRole('button'), `${where}: nine interviewers to hear`).toHaveCount(9)
      await expect.soft(interviewer.getByTestId('stage-caption'), `${where}: the note says it is a preview and what a real interview uses`).toHaveText(HOME_CAPTION)
      await speak.click()
      await expect.soft(face, `${where}: the button makes them speak`).toHaveAttribute('data-status', 'speaking')
      await expect.soft(speak, `${where}: and turns into Stop`).toHaveText('Stop')
      await expect.soft(interviewer.getByTestId('stage-line'), `${where}: the line is on the screen, marked as an example`).toContainText(`I'm ${ROSTER[0].first}.`)
      await expect.soft(interviewer.getByText('Example', { exact: true }), `${where}: the example tag`).toHaveCount(1)
      await speak.click()
      await expect.soft(face, `${where}: Stop brings the face to rest`).toHaveAttribute('data-status', 'idle', { timeout: 3000 })
      await interviewer.getByTestId('pick-6').click()
      await expect.soft(face, `${where}: choosing another interviewer shows theirs`).toHaveAttribute('data-character', '6')
      await expect.soft(face, `${where}: and they speak`).toHaveAttribute('data-status', 'speaking')
      await page.waitForTimeout(1500)
      await interviewer.scrollIntoViewIfNeeded()
      await settle(page)
      await scene.screenshot({ path: path.join(SHOTS_DIR, `home-video-section-speaking-${vp.name}.png`) })
      // The picture can take a while (on a phone most of all), and the line may have ended by itself meanwhile. A press on the button then asks
      // the next question instead of stopping, so ask again first, and press Stop only once the button says so.
      if ((await speak.innerText()).trim() !== 'Stop') await speak.click()
      await expect.soft(speak, `${where}: a question is being asked, and the button says Stop`).toHaveText('Stop')
      await speak.click()
      await expect.soft(face, `${where}: and Stop ends theirs too`).toHaveAttribute('data-status', 'idle', { timeout: 3000 })

      if (vp.name === 'desktop') {
        const nav = page.locator('a[href="#s7"]').first()
        await expect.soft(nav, `${where}: the top menu has a "Video interview" entry`).toHaveText('Video interview')
        await expect.soft(page.locator('header a[href="/pricing"], nav a[href="/pricing"]').first(), `${where}: the top menu links to Pricing`).toBeAttached()
      }

      expect.soft(await overflowing(page), `${where}: nothing reaches past the screen edge`).toEqual([])
      expect.soft(problems, `${where}: no uncaught error and no console error`).toEqual([])
      await scene.scrollIntoViewIfNeeded()
      await page.waitForTimeout(2800) // the pieces of the section slide in one after another
      await settle(page)
      await scene.screenshot({ path: path.join(SHOTS_DIR, `home-video-section-${vp.name}.png`) })
    })
  })
}

test('the site title and description say video interviews', async ({ page }) => {
  await open(page, '/')
  const title = await page.title()
  expect.soft(/video interviews/i.test(title) && title.length <= 70, `the tab title says video interviews and fits a search result (${title.length} characters: "${title}")`).toBe(true)
  const meta = await page.evaluate(() => ({
    description: (document.querySelector('meta[name="description"]') || { getAttribute: () => '' }).getAttribute('content') || '',
    ogTitle: (document.querySelector('meta[property="og:title"]') || { getAttribute: () => '' }).getAttribute('content') || '',
    twitterTitle: (document.querySelector('meta[name="twitter:title"]') || { getAttribute: () => '' }).getAttribute('content') || '',
  }))
  expect.soft(/Practise interviews on video/i.test(meta.description), `the description starts with the video interview (got "${meta.description}")`).toBe(true)
  expect.soft(meta.description.length <= 200, `the description is short enough for a search result (${meta.description.length} characters)`).toBe(true)
  expect.soft(/video interviews/i.test(meta.ogTitle) && /video interviews/i.test(meta.twitterTitle), `the titles used when the site is shared say video interviews (og: "${meta.ogTitle}", twitter: "${meta.twitterTitle}")`).toBe(true)
})

test('the site FAQ answers "Do you offer video interviews?" from the plans, and says whether the paid plans can be bought', async ({ page }) => {
  const { problems } = await open(page, '/faq')
  await rejectCookies(page)
  const ask = page.getByRole('button', { name: 'Do you offer video interviews?' })
  await hydrated(page, '.not-prose button')
  await ask.click()
  const answer = page.locator('.glass', { has: ask })
  await expect.soft(answer, 'the answer opens').toContainText('Yes, it is the heart of the product')
  const said = squash(await answer.innerText())
  if (TRIAL_HAS_VIDEO) expect.soft(said, 'it names the cheapest way in, with its price, from the catalog').toContain(`${TRIAL.name} (${formatInr(TRIAL.price_paise)} for ${TRIAL.duration_days} days)`)
  expect.soft(said, 'it gives the price of an extra video interview').toContain(`${formatInr(VOICE_PACK.price_paise)}`)
  if (PAYMENTS_OFF) expect.soft(said, 'and, while no payment key is set, that the paid plans cannot be bought yet, before it points to the Pricing page').toContain(`${PAYMENTS_SOON_NOTE} The Pricing page has the numbers.`)
  else expect.soft(/Payments are opening soon/.test(said), 'once a payment key is set it says nothing about payments opening soon').toBe(false)
  expect.soft(said.match(FORBIDDEN_TEXT), 'no placeholder or broken text in the answer').toBeFalsy()
  expect.soft(problems, 'no uncaught error and no console error').toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------------
// The footer
// ---------------------------------------------------------------------------------------------------------------------

for (const vp of WIDE_AND_PHONE) {
  test.describe(`footer @ ${vp.name} ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test('leads with the video interview, keeps its promise to the plans and links to the page about it', async ({ page }) => {
      const where = `/terms footer @ ${vp.name}`
      const { problems } = await open(page, '/terms')
      await rejectCookies(page)
      const footer = page.locator('footer')
      await footer.scrollIntoViewIfNeeded()

      const does = footer.getByRole('list', { name: 'What Not Cooked Jobs does' }).locator('> li')
      await expect.soft(does, `${where}: four things it does`).toHaveCount(4)
      await expect.soft(does.first(), `${where}: the first one is the video interview`).toContainText('Practise on video')
      await expect.soft(does.first(), `${where}: it says what the interviewer does`).toContainText(/asks, listens and follows up/)
      await expect.soft(does.first().getByRole('link', { name: /How a video interview works/ }), `${where}: and leads to the page about it`).toHaveAttribute('href', '/video-interview')

      // the promise to the plans comes from the plan catalog
      const promises = footer.getByRole('list', { name: 'What you can count on' }).locator('> li')
      await expect.soft(promises, `${where}: four promises`).toHaveCount(4)
      await expect.soft(promises.first(), `${where}: the first promise is "${FREE_PROMISE}"`).toContainText(FREE_PROMISE)

      // the resume check is described as what it is: a score of the resume against a job description, in the style of hiring software
      await expect.soft(does.nth(1), `${where}: the second one is the resume check, described as an ATS-style score`).toContainText('ATS-style score')

      // the link column, and nothing that says paid plans only add higher limits
      await expect.soft(footer.locator('nav[aria-label="Site map"] a[href="/video-interview"]'), `${where}: the Product column has a link to the video interviews page`).toHaveText('Video interviews')
      const words = squash(await footer.textContent())
      expect.soft(words, `${where}: the call to action beside Start free says what the Free plan includes`).toContain(START_FREE_NOTE)
      if (PAYMENTS_OFF) {
        await expect.soft(footer.getByTestId('footer-payments-note'), `${where}: and that payments are opening soon, because it names a paid plan and its price`).toHaveText(PAYMENTS_SOON_NOTE)
        expect.soft(words, `${where}: the line follows the one about the Free plan`).toContain(`${START_FREE_NOTE} ${PAYMENTS_SOON_NOTE}`)
      } else {
        await expect.soft(footer.getByTestId('footer-payments-note'), `${where}: and says nothing about payments opening soon once a payment key is set`).toHaveCount(0)
      }
      expect.soft(/higher limits/i.test(words), `${where}: the footer no longer says paid plans only add higher limits`).toBe(false)
      expect.soft(words.match(FORBIDDEN_TEXT), `${where}: no placeholder or broken text in the footer`).toBeFalsy()

      expect.soft(await overflowing(page), `${where}: nothing reaches past the screen edge`).toEqual([])
      expect.soft(problems, `${where}: no uncaught error and no console error`).toEqual([])
      await footer.scrollIntoViewIfNeeded()
      await settle(page)
      await footer.screenshot({ path: path.join(SHOTS_DIR, `footer-video-${vp.name}.png`) })
    })
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// The plan cards on /pricing
// ---------------------------------------------------------------------------------------------------------------------

test.describe('pricing page: the video question on every plan card (desktop)', () => {
  test.use({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height } })

  test('comes first, opens, matches the catalog and links to the page about the video interview', async ({ page }) => {
    const { problems } = await open(page, '/pricing')
    await rejectCookies(page)
    await hydrated(page, 'details.tq')
    const price = formatInr(VOICE_PACK.price_paise)

    for (const plan of SHOWN) {
      const label = plan.name
      const card = page.locator(`article[data-plan="${plan.code}"]`)
      const group = card.getByRole('group', { name: `Quick answers about ${plan.name}` })
      const questions = group.locator('details.tq')
      const n = await questions.count()
      expect.soft(n >= 1 && n <= 4, `${label}: one to four questions (found ${n})`).toBe(true)
      const first = questions.first()
      await expect.soft(first, `${label}: the video question comes first`).toHaveAttribute('id', `tq-${plan.code}-video`)
      await expect.soft(first.locator('summary'), `${label}: it is closed to begin with, and it asks about the video interview`).toHaveText(/video interview/i)
      await expect.soft(first, `${label}: closed to begin with`).not.toHaveAttribute('open', '')

      await first.locator('summary').click()
      await expect(first, `${label}: the question opens`).toHaveAttribute('data-state', 'open')
      const answer = first.locator('.tq-answer')
      await expect.soft(answer, `${label}: the answer can be read`).toBeVisible()
      const words = squash(await answer.textContent())
      const count = planLimits(plan).voiceInterviews
      if (count === 0) {
        // a plan without one says so, and names the ways in, with their prices from the catalog
        // (the question on the Free card is "Does the Free plan include a video interview?", so the answer may simply begin with "No.")
        expect.soft(words, `${label}: says it has no video interview`).toMatch(/^No[.,;]|does not include|not included|no video interview/i)
        expect.soft(words, `${label}: and what an extra one costs (${price})`).toContain(price)
        if (TRIAL && planLimits(TRIAL).voiceInterviews) {
          expect.soft(words, `${label}: and what the Trial Pass costs and how long it lasts`).toContain(`${formatInr(TRIAL.price_paise)}`)
          expect.soft(words, `${label}: ... for ${TRIAL.duration_days} days`).toContain(`${TRIAL.duration_days} days`)
        }
      } else {
        expect.soft(words, `${label}: names its own number of video interviews (${count})`).toMatch(new RegExp(`\\b${count}\\b[^.]*video interview|video interview[^.]*\\b${count}\\b`, 'i'))
        expect.soft(words, `${label}: and what an extra one costs (${price})`).toContain(price)
      }
      expect.soft(words.match(FORBIDDEN_TEXT), `${label}: no placeholder or broken text in the answer`).toBeFalsy()
      await expect.soft(answer.locator('a[href="/video-interview"]'), `${label}: links to the page about the video interview`).toHaveCount(1)
      await first.locator('summary').click() // close it again, so the next card is measured with its question closed
      await expect(first, `${label}: a second click closes it`).not.toHaveAttribute('open', '')
    }

    // a picture of one open card, for a human to look at (the last plan shown)
    const showcase = page.locator(`article[data-plan="${SHOWN[SHOWN.length - 1].code}"]`)
    const firstQuestion = showcase.locator('details.tq').first()
    await firstQuestion.locator('summary').click()
    await expect(firstQuestion).toHaveAttribute('data-state', 'open')
    await showcase.scrollIntoViewIfNeeded()
    await settle(page)
    await showcase.screenshot({ path: path.join(SHOTS_DIR, 'pricing-card-video-question-open.png') })
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// The sitemap
// ---------------------------------------------------------------------------------------------------------------------

test('the sitemap lists the video interview page', async ({ request }) => {
  const response = await request.get('/sitemap.xml', { timeout: 200_000 })
  expect(response.status(), '/sitemap.xml answers').toBe(200)
  const xml = await response.text()
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  expect.soft(locs.some((loc) => loc.endsWith('/video-interview')), `the sitemap lists /video-interview (${locs.length} addresses in all)`).toBe(true)
  expect.soft(locs.some((loc) => loc.endsWith('/pricing')), 'and still lists /pricing').toBe(true)
})
