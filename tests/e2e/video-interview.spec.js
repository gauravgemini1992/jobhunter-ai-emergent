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
//   - the interviewer screens on /video-interview, /pricing and the home page: the nine REAL faces (photographs, never drawings) to pick
//     from, the line as text, and, once the recordings have been made, a button that plays the chosen interviewer's own recording (Stop ends
//     it, the keyboard works, a recording that cannot be played is said to be so); nothing is sent anywhere, nothing is asked of the device;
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
import { EXAMPLE_LINES } from '../../services/interview/interviewer-example-lines.js'
import { CLIP_FAILED_TEXT, captionFor } from '../../packages/seo/interviewer-copy.js'
import { INTERVIEWER_CLIPS } from '../../packages/seo/interviewer-clips.js'

test.describe.configure({ timeout: 240_000 }) // the first request to each page compiles it, which is slow in `next dev`

const SHOTS_DIR = process.env.VIDEO_SHOTS_DIR || path.join(os.tmpdir(), 'ncj-video-shots')
fs.mkdirSync(SHOTS_DIR, { recursive: true })

// The recordings of the interviewers exist only after an admin has made them (docs/interviewer-clips.md). Until then the screens show each
// interviewer's photograph and example line as text, with no play button. This spec runs both ways: as it is (no recordings, unless the list in
// the repository has some), and with E2E_FAKE_CLIPS=1, which gives the harness's throwaway copy nine stand-in recordings so that the play button,
// Stop and the failure note exist to be tested (scripts/e2e/stubs/make-fake-clips.mjs).
const WITH_CLIPS = process.env.E2E_FAKE_CLIPS === '1' || Object.keys(INTERVIEWER_CLIPS).length > 0
// The words under the interviewer screens: what the screen is (a recording made in advance, or an example opening line), that the interviewers
// are AI, and what a real interview is (live, built on your own answers, the nine in turn; the face only when the video service is on).
const STAGE_CAPTION = captionFor(WITH_CLIPS)
const HOME_CAPTION = STAGE_CAPTION
const PICKER_LABEL = WITH_CLIPS ? 'Hear an example question from each interviewer' : 'Meet each interviewer'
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
    // the interviewer screen is drawn by the server: the real photograph of the first interviewer, the name, the question and the note under it,
    // and no button and no row of portraits that would do nothing without scripts
    const noScript = page.getByTestId('interviewer-stage')
    await expect.soft(noScript, 'without JavaScript: the interviewer screen is there').toHaveCount(1)
    await expect.soft(noScript.getByTestId('stage-photo'), 'without JavaScript: the first interviewer\'s photograph is in the page').toHaveAttribute('src', stillOf(1))
    await expect.soft(noScript.getByTestId('stage-photo'), 'without JavaScript: and is described by their name, as an AI interviewer').toHaveAttribute('alt', `${ROSTER[0].name}, an AI interviewer`)
    await expect.soft(noScript.getByTestId('stage-face').locator('svg'), 'without JavaScript: nothing is drawn: the face is the photograph').toHaveCount(0)
    await expect.soft(noScript.getByTestId('stage-name'), 'without JavaScript: the interviewer is named and called an AI interviewer').toContainText('AI interviewer')
    await expect.soft(noScript.getByTestId('stage-line'), 'without JavaScript: the first interviewer\'s line is on the screen').toContainText(`I'm ${ROSTER[0].first}.`)
    await expect.soft(noScript.getByTestId('stage-speak'), 'without JavaScript: no button that would do nothing').toHaveCount(0)
    await expect.soft(noScript.getByTestId('stage-picker'), 'without JavaScript: no row of portraits that would do nothing').toHaveCount(0)
    await expect.soft(noScript.getByTestId('stage-play-badge'), 'without JavaScript: no "Play" mark on the face').toHaveCount(0)
    await expect.soft(page.getByTestId('stage-caption'), 'without JavaScript: the note says what the screen is').toHaveText(STAGE_CAPTION)
    if (WITH_CLIPS) expect.soft(await noScript.getByTestId('stage-video').getAttribute('src'), 'without JavaScript: the video has no source, so no recording is downloaded').toBeNull()
  } finally {
    await context.close()
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// The interviewer screens: the nine REAL faces, on /video-interview, /pricing and the home page
// ---------------------------------------------------------------------------------------------------------------------
// The people are the product's own roster, and the faces are photographs of the faces the live video interview animates. Release 12 drew
// them as cartoons and a visitor said what any visitor would: a page that sells a realistic video interview must not show drawings. So what
// is pinned here: every face is a photograph that loads (and a drawing is never put in its place), nothing is drawn, a press plays the
// interviewer's own recording with their own voice, the page never speaks with the visitor's device, never asks for the microphone or the
// camera, never sends anything anywhere, and says honestly when a recording cannot be played or does not exist yet.
//
// The recordings exist only after an admin has made them (docs/interviewer-clips.md). Until then the screens show each interviewer's
// photograph and line as text, with no play button. The two states are two runs of this file: as it is, and with E2E_FAKE_CLIPS=1, which gives
// the throwaway copy nine stand-in recordings (scripts/e2e/stubs/make-fake-clips.mjs) so that the play button, Stop and the failure note
// exist to be tested. Playwright's Chromium cannot decode H.264, so in the second run the <video> element is given a stand-in player (below):
// what is tested is the page's wiring, never the picture inside a recording.
const ROSTER = INTERVIEWER_CHARACTERS.map((c) => ({
  id: c.id,
  name: c.displayName,
  first: c.displayName.split(/\s+/)[0].replace(/\.$/, ''),
}))
const STILL_RE = (id) => (WITH_CLIPS ? new RegExp(`^/interviewers/clips/interviewer-0${id}\\.jpg\\?v=[0-9a-f]{10}$`) : new RegExp(`^/interviewers/interviewer-0${id}-512\\.jpg\\?v=\\d+$`))
const stillOf = STILL_RE
const THUMB_RE = (id) => new RegExp(`^/interviewers/interviewer-0${id}-96\\.jpg\\?v=\\d+$`)
const CLIP_RE = (id) => new RegExp(`/interviewers/clips/interviewer-0${id}\\.mp4\\?v=[0-9a-f]{10}$`)
const ASK = (person) => `Hear ${person.first} ask a question`
const PICK_LABEL = (person) => new RegExp(`^${WITH_CLIPS ? 'Hear a question from' : 'Show'} ${escapeRe(person.name)}, `)

// The stand-in player. `mode` can be changed while a page is open (window.__player.mode = ...).
//   'works'   the recording starts at once, runs `seconds` and ends by itself
//   'slow'    the browser takes `delay` ms to start it, reporting "waiting" first (a slow connection)
//   'blocked' play() is refused (NotAllowedError), as when the browser blocks sound
//   'broken'  the file cannot be played: play() fails and the element reports an error
async function installPlayer(page, mode = 'works', { seconds = 3, delay = 1500 } = {}) {
  await page.addInitScript(({ first, seconds, delay }) => {
    const log = { mode: first, played: [], started: 0, ended: 0, paused: 0 }
    const live = new WeakMap() // element -> { playing, timers }
    const clear = (state) => { if (state) { state.timers.forEach(clearTimeout); state.timers = [] } }
    Object.defineProperty(HTMLMediaElement.prototype, 'paused', { configurable: true, get() { const s = live.get(this); return !(s && s.playing) } })
    HTMLMediaElement.prototype.play = function play() {
      const el = this
      clear(live.get(el))
      const state = { playing: false, timers: [] }
      live.set(el, state)
      log.played.push(el.getAttribute('src'))
      if (log.mode === 'blocked') return Promise.reject(new DOMException('play() was refused', 'NotAllowedError'))
      if (log.mode === 'broken') { state.timers.push(setTimeout(() => el.dispatchEvent(new Event('error')), 30)); return Promise.reject(new DOMException('The media could not be played', 'NotSupportedError')) }
      const begin = () => {
        state.playing = true
        log.started += 1
        el.dispatchEvent(new Event('playing'))
        state.timers.push(setTimeout(() => { state.playing = false; log.ended += 1; el.dispatchEvent(new Event('pause')); el.dispatchEvent(new Event('ended')) }, seconds * 1000))
      }
      if (log.mode === 'slow') { el.dispatchEvent(new Event('waiting')); state.timers.push(setTimeout(begin, delay)) } else state.timers.push(setTimeout(begin, 30))
      return Promise.resolve()
    }
    HTMLMediaElement.prototype.pause = function pause() {
      const state = live.get(this)
      if (!state) return
      clear(state)
      if (state.playing) { state.playing = false; log.paused += 1; this.dispatchEvent(new Event('pause')) }
    }
    window.__player = log
  }, { first: mode, seconds, delay })
}

// The page must never speak with the visitor's own device, ask for the microphone or the camera, or play a sound of its own: the only sound
// is the interviewer's recording. These are counted from before the page loads.
async function watchDevice(page) {
  await page.addInitScript(() => {
    const seen = { speech: 0, media: 0, audio: 0 }
    if (window.speechSynthesis) {
      const speak = window.speechSynthesis.speak.bind(window.speechSynthesis)
      window.speechSynthesis.speak = (...args) => { seen.speech += 1; return speak(...args) }
    }
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      navigator.mediaDevices.getUserMedia = (...args) => { seen.media += 1; return ask(...args) }
    }
    const NativeAudio = window.Audio
    window.Audio = function Audio(...args) { seen.audio += 1; return new NativeAudio(...args) }
    window.__device = seen
  })
}

// Nothing may be sent anywhere but to this site once a visitor starts using the screen: the requests made from now on, not to this site's own host.
function watchRequests(page) {
  const own = new URL(page.url()).host
  const outside = []
  page.on('request', (request) => {
    const url = request.url()
    if (/^(data|blob|about):/.test(url)) return
    if (new URL(url).host !== own) outside.push(url)
  })
  return outside
}

async function stageOn(page, route) {
  const { problems } = await open(page, route)
  await rejectCookies(page)
  const stage = page.getByTestId('interviewer-stage')
  await expect(stage, `${route}: the interviewer screen is on the page`).toHaveCount(1)
  await bringIntoView(page, 'interviewer-stage')
  await expect(stage.getByTestId('stage-picker'), `${route}: the row of portraits appears once the page's scripts run`).toBeVisible({ timeout: 60_000 })
  return { stage, problems, face: stage.getByTestId('stage-face') }
}

// A picture on a screen is a real one: it has loaded at the size we ship, and it weighs a photograph's worth (a drawing of the same size
// is a few kilobytes).
async function expectPhoto(page, image, { size, minBytes, label }) {
  await expect.poll(() => image.evaluate((img) => img.complete && img.naturalWidth > 0), { message: `${label}: the picture loads`, timeout: 30_000 }).toBe(true)
  const info = await image.evaluate((img) => ({ w: img.naturalWidth, h: img.naturalHeight, src: img.currentSrc || img.src }))
  expect.soft(info.w === size && info.h === size, `${label}: it is ${size} by ${size} pixels (${info.w} by ${info.h})`).toBe(true)
  const response = await page.request.get(info.src)
  const body = await response.body()
  expect.soft(response.ok() && /image\/jpeg/.test(response.headers()['content-type'] || '') && body[0] === 0xff && body[1] === 0xd8, `${label}: it is a JPEG`).toBe(true)
  expect.soft(body.length >= minBytes, `${label}: it has a photograph's worth of detail (${body.length} bytes, at least ${minBytes})`).toBe(true)
  return info
}

// No drawn face anywhere on the page, whatever the screen.
async function expectNothingDrawn(page, where) {
  await expect.soft(page.locator('[data-testid="internal-interviewer-face"], [data-testid="stage-face-still"], [data-part]'), `${where}: no drawn face and no part of one`).toHaveCount(0)
}

test.describe('the interviewer screen on /video-interview (desktop)', () => {
  test.use({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height } })

  test('shows the real face of the first interviewer, nine to choose from, and says what it is', async ({ page }) => {
    await installPlayer(page, 'works')
    await watchDevice(page)
    const { stage, face, problems } = await stageOn(page, '/video-interview')

    // before anything is pressed: the first interviewer, at rest, with the line they would open with under the face (marked as an example)
    await expect.soft(face, 'the face of the first interviewer').toHaveAttribute('data-interviewer', '1')
    await expect.soft(stage, 'not speaking').toHaveAttribute('data-speaking', 'false')
    const photo = stage.getByTestId('stage-photo')
    await expect.soft(photo, 'the face is a photograph of the interviewer').toHaveAttribute('src', stillOf(1))
    await expect.soft(photo, 'described by their name, as an AI interviewer').toHaveAttribute('alt', `${ROSTER[0].name}, an AI interviewer`)
    await bringIntoView(page, 'interviewer-stage')
    await expectPhoto(page, photo, { size: 512, minBytes: 10_000, label: 'the first interviewer\'s picture' })
    await expect.soft(stage.getByTestId('stage-name'), 'named, and said to be an AI interviewer').toHaveText(`${ROSTER[0].name} AI interviewer`)
    await expect.soft(stage.getByTestId('stage-line'), 'the line under the face is the first interviewer\'s own, word for word').toHaveText(EXAMPLE_LINES[ROSTER[0].id])
    await expect.soft(stage.getByTestId('stage-manner'), 'how this interviewer goes about it, in the roster\'s words').toHaveText(/^Warm and conversational/)
    await expect.soft(stage.getByText('Example', { exact: true }), 'the line is marked as an example').toHaveCount(1)
    await expect.soft(stage.getByTestId('stage-status'), 'a screen reader is told nothing while nothing plays').toHaveText('')
    await expect.soft(stage.getByTestId('stage-caption'), 'the note says what the screen is, that the interviewers are AI, and that the nine come in turn').toHaveText(STAGE_CAPTION)
    await expectNothingDrawn(page, 'the interviewer screen')

    if (WITH_CLIPS) {
      await expect.soft(stage.getByTestId('stage-speak'), 'the main button offers to hear the first interviewer').toHaveText(ASK(ROSTER[0]))
      await expect.soft(stage.getByTestId('stage-speak'), 'a button whose words change is not also a toggle that says "pressed"').not.toHaveAttribute('aria-pressed')
      await expect.soft(stage.getByTestId('stage-play-badge'), 'the face carries a "Play" mark').toBeVisible()
      await expect.soft(stage.getByTestId('stage-face').locator('svg'), 'the only drawing on the face is the small Play icon').toHaveCount(1)
      await expect.soft(stage.getByTestId('stage-video'), 'the video has no source yet, so nothing is downloaded until a press').not.toHaveAttribute('src', /./)
      expect.soft(await page.evaluate(() => window.__player.played.length), 'no recording was asked for').toBe(0)
    } else {
      await expect.soft(stage.getByTestId('stage-speak'), 'no recording exists yet, so no button that would play nothing').toHaveCount(0)
      await expect.soft(stage.getByTestId('stage-play-badge'), 'and no "Play" mark').toHaveCount(0)
      await expect.soft(stage.getByTestId('stage-face-tap'), 'and the face is not a button').toHaveCount(0)
      await expect.soft(stage.getByTestId('stage-video'), 'and there is no video on the page at all').toHaveCount(0)
      await expect.soft(stage.getByTestId('stage-face').locator('svg'), 'nothing is drawn on the face').toHaveCount(0)
    }

    // nine to choose from, each a real button with a photograph and a name a screen reader can say
    const picker = stage.getByRole('group', { name: PICKER_LABEL })
    await expect.soft(picker.getByRole('button'), 'nine buttons in the group').toHaveCount(9)
    for (const person of ROSTER) {
      const button = stage.getByTestId(`pick-${person.id}`)
      const thumb = button.locator('img')
      await expect.soft(thumb, `${person.name}: the button shows that interviewer's photograph`).toHaveCount(1)
      await expect.soft(thumb, `${person.name}: the small picture is the right file`).toHaveAttribute('src', THUMB_RE(person.id))
      await expect.soft(thumb, `${person.name}: and says nothing twice to a screen reader (the button has the name)`).toHaveAttribute('alt', '')
      await expect.soft(button, `${person.name}: named for a screen reader`).toHaveAttribute('aria-label', PICK_LABEL(person))
      await expect.soft(button, `${person.name}: the first name is under the picture`).toContainText(person.first)
      await expect.soft(button, `${person.name}: only the first interviewer is chosen`).toHaveAttribute('aria-pressed', person.id === 1 ? 'true' : 'false')
      const box = await button.boundingBox()
      expect.soft(box && box.width >= 44 && box.height >= 44, `${person.name}: big enough to tap (${box && Math.round(box.width)}x${box && Math.round(box.height)})`).toBe(true)
    }
    await expectPhoto(page, stage.getByTestId('pick-1').locator('img'), { size: 96, minBytes: 1000, label: 'the first small picture' })
    await expect.soft(stage.getByRole('group', { name: /choose/i }), 'nothing says the visitor chooses who interviews them').toHaveCount(0)

    // the page's own words: it never talks about drawings or the device's voice any more
    const said = squash(await stage.innerText())
    expect.soft(said.match(/drawn|cartoon|illustrat|device.s own voice|made in your browser/i), 'the screen does not mention drawn faces or the device voice').toBeNull()
    expect.soft(await page.evaluate(() => window.__device), 'the page did not speak with the device, ask for the microphone or the camera, or play a sound of its own').toEqual({ speech: 0, media: 0, audio: 0 })
    expect.soft(await overflowing(page), 'nothing reaches past the screen edge').toEqual([])
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
    await stage.scrollIntoViewIfNeeded()
    await settle(page)
    await stage.screenshot({ path: path.join(SHOTS_DIR, 'interviewer-stage-idle-desktop.png') })
  })

  test('choosing an interviewer shows their real face, name and line, and the other eight go quiet', async ({ page }) => {
    await installPlayer(page, 'works', { seconds: 20 })
    const { stage, face, problems } = await stageOn(page, '/video-interview')
    const outside = watchRequests(page)
    for (const id of [4, 9, 1]) {
      const person = ROSTER.find((p) => p.id === id)
      await stage.getByTestId(`pick-${id}`).click()
      await expect.soft(face, `${person.name}: the face changes to theirs`).toHaveAttribute('data-interviewer', String(id))
      await expect.soft(stage.getByTestId('stage-photo'), `${person.name}: it is their photograph`).toHaveAttribute('src', stillOf(id))
      await expect.soft(stage.getByTestId('stage-photo'), `${person.name}: described by their name`).toHaveAttribute('alt', `${person.name}, an AI interviewer`)
      await expectPhoto(page, stage.getByTestId('stage-photo'), { size: 512, minBytes: 10_000, label: `${person.name}'s picture` })
      await expect.soft(stage.getByTestId('stage-name'), `${person.name}: named`).toHaveText(`${person.name} AI interviewer`)
      await expect.soft(stage.getByTestId('stage-line'), `${person.name}: their own line, word for word`).toHaveText(EXAMPLE_LINES[person.id])
      for (const other of ROSTER) await expect.soft(stage.getByTestId(`pick-${other.id}`), `${person.name}: only they are chosen`).toHaveAttribute('aria-pressed', other.id === id ? 'true' : 'false')
      if (WITH_CLIPS) await expect.soft(stage.getByTestId('stage-speak'), `${person.name}: the button offers or stops them`).toHaveText('Stop')
      await expectNothingDrawn(page, person.name)
      if (WITH_CLIPS) { await stage.getByTestId('stage-speak').click(); await expect.soft(stage, `${person.name}: Stop`).toHaveAttribute('data-speaking', 'false') }
    }
    expect.soft(outside, 'nothing was sent anywhere but to this site').toEqual([])
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('a picture that cannot be loaded gives way to two letters on a plain tile, never a broken-image mark', async ({ page }) => {
    await page.route(/\/interviewers\/(clips\/)?interviewer-01[-.](512\.)?jpg/, (route) => route.abort())
    await installPlayer(page, 'works')
    const { stage, face, problems } = await stageOn(page, '/video-interview')
    const letters = ROSTER[0].name.split(/\s+/).map((part) => part.charAt(0)).join('').slice(0, 2)
    await expect.soft(stage.getByTestId('stage-photo'), 'the broken picture is not left on the screen').toHaveCount(0)
    await expect.soft(face.getByText(letters, { exact: true }), `the first interviewer's initials (${letters}) stand in for the face`).toHaveCount(1)
    await expect.soft(stage.getByTestId('stage-name'), 'the name is still there').toHaveText(`${ROSTER[0].name} AI interviewer`)
    await expect.soft(stage.getByTestId('stage-line'), 'and the line').toContainText(`I'm ${ROSTER[0].first}.`)
    await stage.getByTestId('pick-2').click()
    await expect.soft(face.getByTestId('stage-photo'), 'the next interviewer\'s picture is shown as usual').toHaveCount(1)
    await expectPhoto(page, face.getByTestId('stage-photo'), { size: 512, minBytes: 10_000, label: 'the second interviewer\'s picture' })
    expect.soft(problems.filter((p) => p.startsWith('uncaught')), 'nothing went uncaught').toEqual([])
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// With recordings: the button, Stop, switching, scrolling away, a recording that cannot be played
// ---------------------------------------------------------------------------------------------------------------------
test.describe('the interviewer screen plays the interviewer\'s own recording (desktop)', () => {
  test.skip(!WITH_CLIPS, 'the recordings do not exist yet (they are made with the admin clip maker); run with E2E_FAKE_CLIPS=1 to test the controls with stand-in recordings')
  test.use({ viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height } })

  test('a press plays the chosen interviewer\'s recording, their line stays on the screen, and it ends by itself', async ({ page }) => {
    await installPlayer(page, 'works', { seconds: 3 })
    await watchDevice(page)
    const { stage, problems } = await stageOn(page, '/video-interview')
    const outside = watchRequests(page)
    const speak = stage.getByTestId('stage-speak')
    const video = stage.getByTestId('stage-video')
    const shown = squash(await stage.getByTestId('stage-line').innerText())
    await expect.soft(video, 'at rest the video is see-through, so the photograph shows').toHaveCSS('opacity', '0')

    await speak.click()
    await expect.soft(stage, 'it is speaking').toHaveAttribute('data-speaking', 'true')
    await expect.soft(speak, 'the main button turns into Stop').toHaveText('Stop')
    await expect.soft(speak, 'and is not a toggle that says "pressed"').not.toHaveAttribute('aria-pressed')
    await expect.soft(video, 'the recording fades in over the photograph').toHaveCSS('opacity', '1')
    await expect.soft(stage.getByTestId('stage-play-badge'), 'the Play mark is gone while it plays').toHaveCount(0)
    await expect.soft(stage.getByTestId('pick-1'), 'the chosen portrait says it is playing').toHaveAttribute('data-playing', 'true')
    await expect.soft(stage.getByTestId('stage-name'), 'named on the card').toHaveText(`${ROSTER[0].name} AI interviewer`)
    await expect.soft(stage.getByTestId('stage-line'), 'their line stays on the screen as text').toHaveText(shown)
    // a screen reader is told who is asking, but not handed the sentence the recording is saying
    const status = squash(await stage.getByTestId('stage-status').innerText())
    expect.soft(status, 'the screen reader status names the interviewer').toBe(`${ROSTER[0].name} is asking an example question.`)
    expect.soft(status.includes(shown), 'and does not repeat the line the recording says').toBe(false)
    const asked = await page.evaluate(() => window.__player.played)
    expect.soft(asked.length === 1 && CLIP_RE(1).test(asked[0] || ''), `the recording of this interviewer was asked for, with its fingerprint (${asked.join(', ')})`).toBe(true)
    await stage.scrollIntoViewIfNeeded()
    await settle(page)
    await stage.screenshot({ path: path.join(SHOTS_DIR, 'interviewer-stage-speaking-desktop.png') })

    // and it ends by itself, back at rest, with the button offering it again
    await expect.soft(stage, 'not speaking when the recording ends').toHaveAttribute('data-speaking', 'false', { timeout: 15_000 })
    await expect.soft(speak, 'the button offers this interviewer again').toHaveText(ASK(ROSTER[0]))
    await expect.soft(video, 'the photograph is back').toHaveCSS('opacity', '0')
    await expect.soft(stage.getByTestId('stage-play-badge'), 'with its Play mark').toBeVisible()
    await expect.soft(stage.getByTestId('stage-status'), 'the screen reader status is empty again').toHaveText('')
    await expect.soft(stage.getByTestId('stage-line'), 'the line is still on the screen').toHaveText(shown)
    const log = await page.evaluate(() => window.__player)
    expect.soft(log.started === 1 && log.ended === 1, `one recording started and ended (started ${log.started}, ended ${log.ended})`).toBe(true)
    expect.soft(await page.evaluate(() => window.__device), 'the page did not speak with the device, ask for the microphone or the camera, or play a sound of its own').toEqual({ speech: 0, media: 0, audio: 0 })
    expect.soft(outside, 'nothing was sent anywhere but to this site').toEqual([])
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('Stop ends it at once, a press on the face does the same as the button, and the next press starts it from the beginning', async ({ page }) => {
    await installPlayer(page, 'works', { seconds: 20 })
    const { stage, problems } = await stageOn(page, '/video-interview')
    const speak = stage.getByTestId('stage-speak')
    await speak.click()
    await expect.soft(stage, 'the button starts the chosen interviewer').toHaveAttribute('data-speaking', 'true')
    await speak.click()
    await expect.soft(stage, 'Stop: it is at rest at once').toHaveAttribute('data-speaking', 'false', { timeout: 3000 })
    await expect.soft(speak, 'Stop: the button offers to hear them again').toHaveText(ASK(ROSTER[0]))
    expect.soft(await page.evaluate(() => window.__player.paused >= 1), 'Stop: the recording was paused').toBe(true)
    await expect.soft(stage.getByTestId('stage-video'), 'Stop: the photograph is back').toHaveCSS('opacity', '0')

    // the face itself is a button for a finger (the button under it is the one a keyboard and a screen reader use)
    await stage.getByTestId('stage-face-tap').click()
    await expect.soft(stage, 'pressing the face plays the recording').toHaveAttribute('data-speaking', 'true')
    await stage.getByTestId('stage-face-tap').click()
    await expect.soft(stage, 'pressing it again stops it').toHaveAttribute('data-speaking', 'false', { timeout: 3000 })
    await expect.soft(stage.getByTestId('stage-face-tap'), 'the invisible face button is out of the keyboard\'s and the screen reader\'s way').toHaveAttribute('aria-hidden', 'true')
    await expect.soft(stage.getByTestId('stage-face-tap'), '... and out of the tab order').toHaveAttribute('tabindex', '-1')

    await speak.click()
    const played = await page.evaluate(() => window.__player.played)
    expect.soft(played.length === 3 && played.every((src) => CLIP_RE(1).test(src || '')), `each press asks for the same recording again (${played.length} presses)`).toBe(true)
    await speak.click() // Stop
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('a second interviewer replaces the first, only one recording plays, and the keyboard works', async ({ page }) => {
    await installPlayer(page, 'works', { seconds: 20 })
    const { stage, face, problems } = await stageOn(page, '/video-interview')
    const speak = stage.getByTestId('stage-speak')
    await speak.click()
    await expect.soft(stage, 'the first interviewer is speaking').toHaveAttribute('data-speaking', 'true')

    await stage.getByTestId('pick-5').click()
    await expect.soft(face, 'the second pick replaces the first').toHaveAttribute('data-interviewer', '5')
    await expect.soft(stage, 'and they are speaking').toHaveAttribute('data-speaking', 'true')
    await expect.soft(stage.getByTestId('stage-name'), 'the card follows the second pick').toHaveText(`${ROSTER[4].name} AI interviewer`)
    await expect.soft(stage.getByTestId('stage-line'), 'with their own line').toContainText(`I'm ${ROSTER[4].first}.`)
    await expect.soft(stage.getByTestId('pick-1'), 'the first pick is no longer chosen').toHaveAttribute('aria-pressed', 'false')
    await expect.soft(stage.getByTestId('pick-1'), 'nor playing').toHaveAttribute('data-playing', 'false')
    await expect.soft(stage.getByTestId('pick-5'), 'the second pick is chosen').toHaveAttribute('aria-pressed', 'true')
    await expect.soft(stage.getByTestId('pick-5'), 'and playing').toHaveAttribute('data-playing', 'true')
    await expect.soft(stage.getByTestId('stage-status'), 'the screen reader status names the second interviewer').toHaveText(`${ROSTER[4].name} is asking an example question.`)
    const log = await page.evaluate(() => window.__player)
    expect.soft(log.played.length === 2 && CLIP_RE(1).test(log.played[0] || '') && CLIP_RE(5).test(log.played[1] || ''), `their own recording was asked for (${log.played.join(', ')})`).toBe(true)
    expect.soft(log.started - log.ended - log.paused <= 1, `only one recording plays at a time (started ${log.started}, ended ${log.ended}, stopped ${log.paused})`).toBe(true)

    // the keyboard: focus a portrait, press Enter, and that interviewer speaks; Space on the main button stops them
    await stage.getByTestId('pick-4').focus()
    await page.keyboard.press('Enter')
    await expect.soft(face, 'Enter on a focused portrait shows that interviewer').toHaveAttribute('data-interviewer', '4')
    await expect.soft(stage, 'and they speak').toHaveAttribute('data-speaking', 'true')
    await speak.focus()
    await page.keyboard.press('Space')
    await expect.soft(stage, 'Space on the main button stops them').toHaveAttribute('data-speaking', 'false', { timeout: 3000 })
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('scrolling away, or hiding the tab, stops the recording, and nothing starts it again by itself', async ({ page }) => {
    await installPlayer(page, 'works', { seconds: 60 })
    const { stage, problems } = await stageOn(page, '/video-interview')
    const speak = stage.getByTestId('stage-speak')
    await speak.click()
    await expect.soft(stage, 'it is speaking').toHaveAttribute('data-speaking', 'true')
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect.soft(stage, 'the recording stops when the screen has left the window').toHaveAttribute('data-speaking', 'false', { timeout: 10_000 })
    expect.soft(await page.evaluate(() => window.__player.paused >= 1), 'the recording was paused').toBe(true)
    await page.evaluate(() => window.scrollTo(0, 0))
    await stage.scrollIntoViewIfNeeded()
    await page.waitForTimeout(800)
    await expect.soft(stage, 'back in sight it stays at rest: nothing plays by itself').toHaveAttribute('data-speaking', 'false')
    await expect.soft(speak, 'and the button offers the interviewer again').toHaveText(ASK(ROSTER[0]))

    await speak.click()
    await expect.soft(stage, 'pressed again, it speaks').toHaveAttribute('data-speaking', 'true')
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')) })
    await expect.soft(stage, 'a hidden tab stops the recording').toHaveAttribute('data-speaking', 'false', { timeout: 5000 })
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')) })
    await page.waitForTimeout(500)
    await expect.soft(stage, 'and showing it again does not start it').toHaveAttribute('data-speaking', 'false')
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
  })

  test('a screen reader is told who is asking, and the line itself is on the screen, not in a live region', async ({ page }) => {
    await installPlayer(page, 'works', { seconds: 3 })
    const { stage } = await stageOn(page, '/video-interview')
    const LIVE = '[aria-live], [role="status"], [role="alert"], [role="log"]'
    await expect.soft(stage.locator(LIVE), 'the only live region is the status line').toHaveCount(1)
    await expect.soft(stage.locator(`:is(${LIVE}) [data-testid="stage-line"], [data-testid="stage-line"] :is(${LIVE})`), 'the line is not inside a live region').toHaveCount(0)
    await expect.soft(stage.getByTestId('stage-status'), 'the live region is the status line').toHaveAttribute('role', 'status')
    await expect.soft(stage.getByTestId('stage-status'), 'empty while nothing plays').toHaveText('')
    await expect.soft(stage.getByTestId('stage-video'), 'the video itself is hidden from a screen reader (the recording is sound for them)').toHaveAttribute('aria-hidden', 'true')
    await stage.getByTestId('pick-3').click()
    await expect.soft(stage, 'the third interviewer speaks').toHaveAttribute('data-speaking', 'true')
    const status = squash((await stage.getByTestId('stage-status').textContent()) || '')
    expect.soft(status, 'it names the interviewer').toBe(`${ROSTER[2].name} is asking an example question.`)
    await expect.soft(stage, 'it ends by itself').toHaveAttribute('data-speaking', 'false', { timeout: 15_000 })
    await expect.soft(stage.getByTestId('stage-status'), 'and is empty again').toHaveText('')
  })

  test('a recording that cannot be played says so, keeps the question as text, and the next press can still work', async ({ page }) => {
    await installPlayer(page, 'blocked')
    const { stage, face, problems } = await stageOn(page, '/video-interview')
    const speak = stage.getByTestId('stage-speak')
    const shown = squash(await stage.getByTestId('stage-line').innerText())

    await speak.click() // the browser refuses to play
    await expect.soft(stage.getByTestId('stage-failed'), 'the page says the recording could not be played').toHaveText(CLIP_FAILED_TEXT)
    await expect.soft(stage.getByTestId('stage-status'), 'a screen reader is told so too').toHaveText(CLIP_FAILED_TEXT)
    await expect.soft(stage, 'nothing is playing').toHaveAttribute('data-speaking', 'false')
    await expect.soft(speak, 'the button is back to offering it').toHaveText(ASK(ROSTER[0]))
    await expect.soft(stage.getByTestId('stage-line'), 'the question is still on the screen as text').toHaveText(shown)
    await expect.soft(stage.getByTestId('stage-photo'), 'and so is the photograph').toBeVisible()

    await page.evaluate(() => { window.__player.mode = 'works' })
    await speak.click()
    await expect.soft(stage, 'a later press works once the browser allows it').toHaveAttribute('data-speaking', 'true')
    await expect.soft(stage.getByTestId('stage-failed'), 'and the old notice is gone').toHaveCount(0)
    await speak.click() // Stop

    await page.evaluate(() => { window.__player.mode = 'broken' })
    await stage.getByTestId('pick-3').click() // a file that is not a video: the player refuses and reports an error
    await expect.soft(stage.getByTestId('stage-failed'), 'a recording the browser cannot decode gives the same notice').toHaveText(CLIP_FAILED_TEXT)
    await expect.soft(face, 'the third interviewer is still the one shown').toHaveAttribute('data-interviewer', '3')
    await expect.soft(stage, 'nothing is playing').toHaveAttribute('data-speaking', 'false')
    await stage.scrollIntoViewIfNeeded()
    await settle(page)
    await stage.screenshot({ path: path.join(SHOTS_DIR, 'interviewer-stage-failed-desktop.png') })
    expect.soft(problems.filter((p) => p.startsWith('uncaught')), 'nothing went uncaught').toEqual([])
  })

  test('with no stand-in player, a file the browser cannot play gives the same notice and the question stays', async ({ page }) => {
    // Whatever the browser, "not a video" cannot be played: the real <video> element reports the error.
    await page.route(/\/interviewers\/clips\/interviewer-0\d\.mp4/, (route) => route.fulfill({ status: 200, contentType: 'video/mp4', body: 'this is not a video' }))
    const { stage, problems } = await stageOn(page, '/video-interview')
    await stage.getByTestId('stage-speak').click()
    await expect.soft(stage.getByTestId('stage-failed'), 'the notice appears').toHaveText(CLIP_FAILED_TEXT, { timeout: 20_000 })
    await expect.soft(stage, 'nothing is playing').toHaveAttribute('data-speaking', 'false')
    await expect.soft(stage.getByTestId('stage-speak'), 'the button offers it again').toHaveText(ASK(ROSTER[0]))
    await expect.soft(stage.getByTestId('stage-line'), 'the question is on the screen').toContainText(`I'm ${ROSTER[0].first}.`)
    expect.soft(problems.filter((p) => p.startsWith('uncaught')), 'nothing went uncaught').toEqual([])
  })

  test('on a slow connection the button says Stop while it loads, and a press that is stopped while loading is never heard afterwards', async ({ page }) => {
    await installPlayer(page, 'slow', { seconds: 3, delay: 2500 })
    const { stage, problems } = await stageOn(page, '/video-interview')
    const speak = stage.getByTestId('stage-speak')
    await speak.click()
    await expect.soft(speak, 'while it loads the button already says Stop').toHaveText('Stop')
    await expect.soft(stage, 'but nothing is speaking yet').toHaveAttribute('data-speaking', 'false')
    await expect.soft(stage.getByTestId('stage-status'), 'and a screen reader is told nothing yet').toHaveText('')
    await speak.click() // Stop, before it has started
    await expect.soft(speak, 'Stop while loading: the button offers it again').toHaveText(ASK(ROSTER[0]))
    await page.waitForTimeout(3200)
    await expect.soft(stage, 'the recording that was stopped while loading never starts afterwards').toHaveAttribute('data-speaking', 'false')
    expect.soft(await page.evaluate(() => window.__player.started), 'it never started').toBe(0)

    await speak.click()
    await expect.soft(stage, 'pressed again and left alone, it starts when it has loaded').toHaveAttribute('data-speaking', 'true', { timeout: 10_000 })
    await expect.soft(stage, 'and ends by itself').toHaveAttribute('data-speaking', 'false', { timeout: 15_000 })
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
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

// What a press does: with recordings it plays them (and the main button says Stop), without them it only shows the interviewer.
async function stopIfPlaying(screen) {
  if (!WITH_CLIPS) return
  const speak = screen.getByTestId('stage-speak')
  if ((await speak.innerText()).trim() === 'Stop') await speak.click()
  await expect(screen, 'at rest').toHaveAttribute('data-speaking', 'false', { timeout: 5000 })
}

for (const width of [414, 390, 375, 360, 340, 320]) {
  test(`the buttons stay inside the card, and choosing another interviewer does not move them @ ${width}px`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ viewport: { width, height: 800 }, baseURL })
    try {
      const page = await context.newPage()
      await installPlayer(page, 'works', { seconds: 30 })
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
      const anchors = () => Promise.all([documentTops(stage.getByTestId(WITH_CLIPS ? 'stage-speak' : 'stage-picker')), documentTops(stage.getByTestId('pick-1')), documentTops(stage.getByTestId('stage-caption'))])
      const tops = []
      for (const person of ROSTER) {
        await stage.getByTestId(`pick-${person.id}`).click()
        await expect(stage.getByTestId('stage-name')).toContainText(person.name)
        tops.push(await anchors())
      }
      await stopIfPlaying(stage) // the label goes back to "Hear ... ask a question", which must not move anything either
      tops.push(await anchors())
      const spread = (i) => Math.max(...tops.map((t) => t[i])) - Math.min(...tops.map((t) => t[i]))
      expect.soft(spread(0) <= 1.5 && spread(1) <= 1.5 && spread(2) <= 1.5, `${width}px: the main controls, the first portrait and the note stay put through all nine, playing and at rest (moved ${spread(0)}px, ${spread(1)}px and ${spread(2)}px)`).toBe(true)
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
      await installPlayer(page, 'works', { seconds: 30 })
      const { problems } = await open(page, '/')
      await rejectCookies(page)
      const interviewer = page.locator('#s7').getByTestId('home-interviewer')
      await bringIntoView(page, 'home-interviewer')
      await expect(interviewer.getByTestId('stage-picker')).toBeVisible({ timeout: 60_000 })
      const rootBox = await interviewer.boundingBox()
      expect.soft(rootBox && rootBox.x >= 0 && rootBox.x + rootBox.width <= width + 1, `${width}px: the scene sits inside the screen`).toBe(true)
      for (const person of ROSTER) {
        const b = await interviewer.getByTestId(`pick-${person.id}`).boundingBox()
        expect.soft(b && b.x >= 0 && b.x + b.width <= width + 1 && rootBox && b.x >= rootBox.x - 1 && b.x + b.width <= rootBox.x + rootBox.width + 1, `${width}px: ${person.name}'s button is inside the scene and the screen (${b && Math.round(b.x)}..${b && Math.round(b.x + b.width)})`).toBe(true)
      }
      const anchors = () => Promise.all([documentTops(interviewer.getByTestId(WITH_CLIPS ? 'stage-speak' : 'stage-picker')), documentTops(interviewer.getByTestId('pick-1')), documentTops(interviewer.getByTestId('stage-caption'))])
      const tops = []
      for (const person of ROSTER) {
        await interviewer.getByTestId(`pick-${person.id}`).click()
        await expect(interviewer.getByTestId('stage-name')).toContainText(person.name)
        tops.push(await anchors())
      }
      await stopIfPlaying(interviewer)
      tops.push(await anchors())
      const spread = (i) => Math.max(...tops.map((t) => t[i])) - Math.min(...tops.map((t) => t[i]))
      expect.soft(spread(0) <= 1.5 && spread(1) <= 1.5 && spread(2) <= 1.5, `${width}px: the main controls, the first portrait and the note stay put through all nine, playing and at rest (moved ${spread(0)}px, ${spread(1)}px and ${spread(2)}px)`).toBe(true)
      expect.soft(await overflowing(page), `${width}px: nothing reaches past the screen edge`).toEqual([])
      expect.soft(problems, `${width}px: no uncaught error and no console error`).toEqual([])
    } finally {
      await context.close()
    }
  })
}

test('with reduced motion the bars of the home scene hold still while a recording plays, and without it they move', async ({ browser, baseURL }) => {
  const heights = (page) => page.evaluate(() => [...document.querySelectorAll('[data-testid="home-bars"] > div')].map((el) => Math.round(el.getBoundingClientRect().height * 10) / 10))
  const moved = async (reducedMotion) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, baseURL, reducedMotion })
    try {
      const page = await context.newPage()
      await installPlayer(page, 'works', { seconds: 30 })
      const { problems } = await open(page, '/')
      await rejectCookies(page)
      const interviewer = page.locator('#s7').getByTestId('home-interviewer')
      await bringIntoView(page, 'home-interviewer')
      await expect(interviewer.getByTestId('stage-picker')).toBeVisible({ timeout: 60_000 })
      if (WITH_CLIPS) {
        await interviewer.getByTestId('stage-speak').click()
        await expect(interviewer).toHaveAttribute('data-speaking', 'true')
      }
      await page.waitForTimeout(500)
      const seen = []
      for (let i = 0; i < 6; i += 1) { seen.push(JSON.stringify(await heights(page))); await page.waitForTimeout(170) }
      if (WITH_CLIPS) {
        await interviewer.getByTestId('stage-speak').click() // Stop
        await expect(interviewer).toHaveAttribute('data-speaking', 'false')
      }
      // Once the recording has stopped the bars settle and stay settled. A repeat left running after the stop would keep them going for ever.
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
  if (WITH_CLIPS) expect.soft(normal.distinct >= 3, 'normally the bars change from one moment to the next while a recording plays').toBe(true)
  else expect.soft(normal.distinct, 'with no recording to play, the bars hold still').toBe(1)
  expect.soft(reduced.distinct, 'with reduced motion they hold still').toBe(1)
  expect.soft(normal.idleDistinct, 'normally, at rest the bars hold still (they do not keep moving)').toBe(1)
  expect.soft(reduced.idleDistinct, 'with reduced motion, at rest they hold still too').toBe(1)
  expect.soft(normal.idleHeights.length === 28 && normal.idleHeights.every((h) => h === 5), `at rest every bar is at its resting height (${normal.idleHeights.join(', ')})`).toBe(true)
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
        await installPlayer(page, 'works', { seconds: 20 })
        const { stage, face, problems } = await stageOn(page, '/video-interview')
        const box = await stage.boundingBox()
        expect.soft(box && box.x >= 0 && box.x + box.width <= vp.width + 1, `${vp.name}: the screen sits inside the screen edge (x ${box && Math.round(box.x)}, width ${box && Math.round(box.width)})`).toBe(true)
        for (const person of ROSTER) {
          const b = await stage.getByTestId(`pick-${person.id}`).boundingBox()
          expect.soft(b && b.x >= 0 && b.x + b.width <= vp.width + 1 && b.width >= 44 && b.height >= 44, `${vp.name}: ${person.name}'s button is inside the screen and big enough to tap (${b && Math.round(b.x)}..${b && Math.round(b.x + b.width)}, ${b && Math.round(b.width)}x${b && Math.round(b.height)})`).toBe(true)
        }
        // a real tap on the phone (the context has touch); the tablet context has none, so a click stands in there
        if (vp.name === 'phone') await stage.getByTestId('pick-9').tap()
        else await stage.getByTestId('pick-9').click()
        await expect.soft(face, `${vp.name}: tapping an interviewer shows them`).toHaveAttribute('data-interviewer', '9')
        await expect.soft(stage.getByTestId('stage-line'), `${vp.name}: their line is on the screen`).toContainText(`I'm ${ROSTER[8].first}.`)
        await expect.soft(stage.getByTestId('stage-photo'), `${vp.name}: their photograph is shown`).toHaveAttribute('src', stillOf(9))
        await expectPhoto(page, stage.getByTestId('stage-photo'), { size: 512, minBytes: 10_000, label: `${vp.name}: the ninth interviewer's picture` })
        if (WITH_CLIPS) {
          await expect.soft(stage, `${vp.name}: and they speak`).toHaveAttribute('data-speaking', 'true')
          await page.waitForTimeout(800)
        }
        await stage.scrollIntoViewIfNeeded()
        await settle(page)
        await stage.screenshot({ path: path.join(SHOTS_DIR, `interviewer-stage-speaking-${vp.name}.png`) })
        await stopIfPlaying(stage)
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

  test('is in the video interview section, shows real faces, and a press shows (and plays) an interviewer', async ({ page }) => {
    await installPlayer(page, 'works', { seconds: 3 })
    const { stage, face, problems } = await stageOn(page, '/pricing')
    await expect.soft(page.locator('#video-interview').getByTestId('interviewer-stage'), 'it sits in the video interview section').toHaveCount(1)
    await expect.soft(page.getByTestId('interviewer-stage'), 'there is one of them on the page').toHaveCount(1)
    await expect.soft(stage.getByTestId('pick-1').locator('img'), 'nine photographs to choose from, as on the video interview page').toHaveCount(1)
    await expect.soft(stage.getByRole('group', { name: PICKER_LABEL }).getByRole('button'), 'nine buttons').toHaveCount(9)
    await expect.soft(face, 'the first interviewer is shown').toHaveAttribute('data-interviewer', '1')
    await expectPhoto(page, stage.getByTestId('stage-photo'), { size: 512, minBytes: 10_000, label: 'the first interviewer\'s picture' })
    await stage.getByTestId('pick-8').click()
    await expect.soft(face, 'the chosen interviewer is shown').toHaveAttribute('data-interviewer', '8')
    await expect.soft(stage.getByTestId('stage-photo'), 'with their photograph').toHaveAttribute('src', stillOf(8))
    await expect.soft(stage.getByTestId('stage-caption'), 'the note says what the screen is').toHaveText(STAGE_CAPTION)
    await expectNothingDrawn(page, '/pricing')
    if (WITH_CLIPS) {
      await expect.soft(stage, 'and they speak').toHaveAttribute('data-speaking', 'true')
      await expect.soft(stage, 'and it ends by itself').toHaveAttribute('data-speaking', 'false', { timeout: 15_000 })
    }
    expect.soft(await overflowing(page), 'nothing reaches past the screen edge').toEqual([])
    expect.soft(problems, 'no uncaught error and no console error').toEqual([])
    await stage.scrollIntoViewIfNeeded()
    await settle(page)
    await stage.screenshot({ path: path.join(SHOTS_DIR, 'interviewer-stage-pricing-desktop.png') })
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// The screens are light: no recording and no drawing code is fetched for a visitor who only looks
// ---------------------------------------------------------------------------------------------------------------------
// The photographs are lazy (the browser fetches one when the screen is near), and a recording is fetched only after a press. There is no
// drawing code and no live face to download any more, so there is no second, "live" screen that takes the resting one's place: the page
// is the same with and without its scripts, apart from the buttons, whose room is held so nothing moves when they appear.
const SCREENS = [
  { route: '/video-interview', name: 'the Video interview page', testid: 'interviewer-stage' },
  { route: '/pricing', name: 'the Pricing page', testid: 'interviewer-stage' },
  { route: '/', name: 'the home page', testid: 'home-interviewer' },
]

// How far a screen is below the bottom edge of the window right now (negative: part of it is inside the window).
const belowFold = (view) => view.evaluate((el) => Math.round(el.getBoundingClientRect().top - window.innerHeight))

// Where things are: the size of the screen, where it starts on the page, how far below it the next thing on the page starts, and where
// the name, the line and the note sit inside the screen. (The height of the whole page is not used: the footer's columns are drawn open by
// the server, so a crawler and a visitor with no scripts see every link, and they fold shut on a phone once the scripts have run. That is
// right, it is far below the screen, and it says nothing about the screen.)
async function measure(view) {
  return view.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const inside = (id) => {
      const part = el.querySelector(`[data-testid="${id}"]`)
      return part ? Math.round((part.getBoundingClientRect().top - r.top) * 10) / 10 : null
    }
    // climb out of the screen to the first thing that has something after it, and see how far below the screen that starts
    let node = el
    while (node && !node.nextElementSibling) node = node.parentElement
    const next = node ? node.nextElementSibling : null
    const below = next ? Math.round((next.getBoundingClientRect().top - r.bottom) * 10) / 10 : null
    return { width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10, top: Math.round(r.top + window.scrollY), below, face: inside('stage-face'), name: inside('stage-name'), line: inside('stage-line'), manner: inside('stage-manner'), caption: inside('stage-caption') }
  })
}

test.describe('the interviewer screens are light', () => {
  test.use({ viewport: { width: 1280, height: 720 } })

  for (const screen of SCREENS) {
    test(`${screen.name}: no recording, and no picture of a screen that is far below, is fetched for a visitor who only looks`, async ({ page }) => {
      await installPlayer(page, 'works')
      const fetched = []
      page.on('request', (request) => { fetched.push(request.url()) })
      const { problems } = await open(page, screen.route)
      await rejectCookies(page)
      const view = page.getByTestId(screen.testid)
      await expect(view, `${screen.name}: the screen is on the page`).toHaveCount(1)
      const gap = await belowFold(view)
      expect(gap, `${screen.name}: the screen is below the first window, not in it (${gap}px below its bottom edge)`).toBeGreaterThan(0)
      await page.waitForTimeout(3000) // time enough for anything that was going to load to have loaded

      // A screen that is far below the window (further than any browser looks ahead when it loads lazy pictures) fetches nothing at all. A screen
      // that is only a little below it (the one on the Video interview page is the main thing on it) may have its pictures fetched by the browser
      // a moment early, which is what lazy loading is for; what is pinned there is that they are marked lazy, below, and that no recording and
      // no drawing code is ever fetched for a visitor who only looks.
      const far = gap > 2800
      expect.soft(fetched.filter((url) => /\/interviewers\/clips\/.*\.mp4/.test(url)), `${screen.name}: no recording was asked for`).toEqual([])
      expect.soft(fetched.filter((url) => /\/_next\/static\/chunks\/.*(internal-avatar|InternalInterviewer|_internal_avatar)/i.test(url)), `${screen.name}: no drawing code was sent`).toEqual([])
      if (far) expect.soft(fetched.filter((url) => /\/interviewers\/interviewer-0\d-96\.jpg/.test(url)), `${screen.name}: the small pictures are not fetched while their screen is out of sight`).toEqual([])
      // the picture of the screen itself is lazy: attribute checked in the page, and, when the screen is far enough below the window for
      // every browser to leave it alone, in the requests too
      await expect.soft(view.getByTestId('stage-photo'), `${screen.name}: the picture is marked lazy, so the browser waits until the visitor is near`).toHaveAttribute('loading', 'lazy')
      if (far) expect.soft(fetched.filter((url) => /\/interviewers\/(clips\/)?interviewer-01/.test(url)), `${screen.name}: the first picture is not fetched while its screen is far below`).toEqual([])

      await bringIntoView(page, screen.testid)
      await expect(view.getByTestId('stage-picker')).toBeVisible({ timeout: 60_000 })
      await expectPhoto(page, view.getByTestId('stage-photo'), { size: 512, minBytes: 10_000, label: `${screen.name}: the first picture` })
      await expect.soft(view.getByTestId('pick-9').locator('img'), `${screen.name}: the small pictures are lazy too`).toHaveAttribute('loading', 'lazy')
      if (WITH_CLIPS) {
        expect.soft(fetched.filter((url) => /\/interviewers\/clips\/.*\.mp4/.test(url)), `${screen.name}: still no recording asked for (nothing was pressed)`).toEqual([])
        await view.getByTestId('stage-speak').click()
        await expect.soft(view, `${screen.name}: a press plays it`).toHaveAttribute('data-speaking', 'true')
        expect.soft(CLIP_RE(1).test((await page.evaluate(() => window.__player.played))[0] || ''), `${screen.name}: and it is the first interviewer's recording that is asked for`).toBe(true)
        await view.getByTestId('stage-speak').click()
      }
      expect.soft(problems, `${screen.name}: no uncaught error and no console error`).toEqual([])
    })
  }
})

for (const width of [1280, 768, 390, 360, 320]) {
  for (const screen of SCREENS) {
    test(`${screen.name}: the screen is the same size, and in the same place, with and without scripts @ ${width}px`, async ({ browser, baseURL }) => {
      const sized = { viewport: { width, height: 800 }, baseURL }
      const bare = await browser.newContext({ ...sized, javaScriptEnabled: false })
      const live = await browser.newContext(sized)
      try {
        // the page as the server sends it, with no scripts at all
        const barePage = await bare.newPage()
        await barePage.goto(screen.route, { waitUntil: 'load', timeout: 200_000 })
        const bareView = barePage.getByTestId(screen.testid)
        await expect(bareView).toHaveCount(1)
        await expect(bareView.getByTestId('stage-speak'), `${width}px: with no scripts there is no button`).toHaveCount(0)
        const before = await measure(bareView)

        // the same page with its scripts, once they have taken over
        const page = await live.newPage()
        await installPlayer(page, 'works')
        const { problems } = await open(page, screen.route)
        await rejectCookies(page)
        const view = page.getByTestId(screen.testid)
        await bringIntoView(page, screen.testid)
        await expect(view.getByTestId('stage-picker'), `${width}px: the portraits arrive with the scripts`).toBeVisible({ timeout: 60_000 })
        await settle(page)
        await page.waitForTimeout(1200) // the home scene's pieces slide in
        const after = await measure(view)

        const near = (a, b, slack) => a !== null && b !== null && Math.abs(a - b) <= slack
        expect.soft(near(before.width, after.width, 1), `${width}px: same width (${before.width} then ${after.width})`).toBe(true)
        expect.soft(near(before.height, after.height, 1), `${width}px: same height (${before.height} then ${after.height})`).toBe(true)
        // (the home page keeps growing and shrinking by a few pixels on its own while its other parts settle, with or without this screen, so
        // where the screen starts and what follows it say nothing there; the size of the screen and where its parts sit are what is compared)
        if (screen.route !== '/') {
          expect.soft(near(before.top, after.top, 2), `${width}px: the screen starts at the same height on the page (${before.top} then ${after.top})`).toBe(true)
          expect.soft(near(before.below, after.below, 2), `${width}px: the next thing on the page starts as far below the screen as before (${before.below} then ${after.below})`).toBe(true)
        }
        for (const part of ['face', 'name', 'line', 'manner', 'caption']) {
          expect.soft(near(before[part], after[part], 1), `${width}px: the ${part} sits in the same place inside the screen (${before[part]} then ${after[part]})`).toBe(true)
        }
        expect.soft(await overflowing(page), `${width}px: nothing reaches past the screen edge`).toEqual([])
        expect.soft(problems, `${width}px: no uncaught error and no console error`).toEqual([])
        if (width === 320 || width === 1280) {
          const box = await view.evaluate((el) => { const r = el.getBoundingClientRect(); return { x: Math.max(0, r.left + window.scrollX), y: r.top + window.scrollY, width: r.width, height: r.height } })
          await page.screenshot({ path: path.join(SHOTS_DIR, `${screen.testid}-${screen.route === '/' ? 'home' : screen.route.slice(1)}-${width}.png`), fullPage: true, clip: box })
        }
      } finally {
        await bare.close()
        await live.close()
      }
    })
  }
}

test('the home page without JavaScript still shows the real face of the first interviewer, their line and the note, and no button', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: VIEWPORTS[0].width, height: VIEWPORTS[0].height }, baseURL })
  try {
    const warm = await context.request.get(new URL('/', baseURL).toString(), { timeout: 200_000 })
    expect(warm.status(), 'the warm-up request').toBe(200)
    await warm.body()
    const page = await context.newPage()
    await page.goto('/', { waitUntil: 'load', timeout: 200_000 })
    const scene = page.locator('#s7').getByTestId('home-interviewer')
    await expect.soft(scene, 'without JavaScript: the interviewer is in the video scene').toHaveCount(1)
    await expect.soft(scene.getByTestId('stage-photo'), 'without JavaScript: their photograph is in the page').toHaveAttribute('src', stillOf(1))
    await expect.soft(scene.getByTestId('stage-photo'), 'without JavaScript: described by their name, as an AI interviewer').toHaveAttribute('alt', `${ROSTER[0].name}, an AI interviewer`)
    await expect.soft(scene.getByTestId('stage-face').locator('svg'), 'without JavaScript: nothing is drawn: the face is the photograph').toHaveCount(0)
    await expect.soft(scene.getByTestId('stage-name'), 'without JavaScript: the interviewer is named and called an AI interviewer').toHaveText(`${ROSTER[0].name} AI interviewer`)
    await expect.soft(scene.getByTestId('stage-line'), 'without JavaScript: their line is on the page').toContainText(`I'm ${ROSTER[0].first}.`)
    await expect.soft(scene.getByTestId('stage-caption'), 'without JavaScript: the note says what the screen is').toHaveText(HOME_CAPTION)
    await expect.soft(scene.getByTestId('stage-speak'), 'without JavaScript: no button that would do nothing').toHaveCount(0)
    await expect.soft(scene.getByTestId('stage-picker'), 'without JavaScript: no row of portraits that would do nothing').toHaveCount(0)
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
      await installPlayer(page, 'works', { seconds: 20 })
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

      // the interviewer: the real face of the first interviewer with nine to choose from; once recordings exist the button plays the chosen
      // one asking an example question, and Stop ends it
      const interviewer = scene.getByTestId('home-interviewer')
      await expect.soft(interviewer, `${where}: the interviewer stands in the middle of the scene (the purple orb is gone)`).toHaveCount(1)
      await expect.soft(scene.getByText('See the interviewer listen'), `${where}: nothing is left of the old orb button`).toHaveCount(0)
      await bringIntoView(page, 'home-interviewer')
      await expect(interviewer.getByTestId('stage-picker'), `${where}: the portraits appear once the page's scripts run`).toBeVisible({ timeout: 60_000 })
      const face = interviewer.getByTestId('stage-face')
      await expect.soft(face, `${where}: the first interviewer's face is shown`).toHaveAttribute('data-interviewer', '1')
      await expect.soft(interviewer.getByTestId('stage-photo'), `${where}: it is their photograph`).toHaveAttribute('src', stillOf(1))
      await expectPhoto(page, interviewer.getByTestId('stage-photo'), { size: 512, minBytes: 10_000, label: `${where}: the first interviewer's picture` })
      await expectNothingDrawn(page, where)
      await expect.soft(interviewer.getByTestId('stage-name'), `${where}: named, and called an AI interviewer`).toHaveText(`${ROSTER[0].name} AI interviewer`)
      await expect.soft(interviewer.getByTestId('stage-line'), `${where}: the line is on the screen, marked as an example`).toContainText(`I'm ${ROSTER[0].first}.`)
      await expect.soft(interviewer.getByText('Example', { exact: true }), `${where}: the example tag`).toHaveCount(1)
      await expect.soft(interviewer.getByRole('group', { name: PICKER_LABEL }).getByRole('button'), `${where}: nine interviewers`).toHaveCount(9)
      await expect.soft(interviewer.getByTestId('stage-caption'), `${where}: the note says what the screen is and what a real interview is`).toHaveText(HOME_CAPTION)
      const speak = interviewer.getByTestId('stage-speak')
      if (WITH_CLIPS) {
        await expect.soft(speak, `${where}: the button offers to hear the first interviewer`).toHaveText(ASK(ROSTER[0]))
        await speak.click()
        await expect.soft(interviewer, `${where}: the button makes them speak`).toHaveAttribute('data-speaking', 'true')
        await expect.soft(speak, `${where}: and turns into Stop`).toHaveText('Stop')
        await speak.click()
        await expect.soft(interviewer, `${where}: Stop brings the face to rest`).toHaveAttribute('data-speaking', 'false', { timeout: 3000 })
      } else {
        await expect.soft(speak, `${where}: no recording exists yet, so no button that would play nothing`).toHaveCount(0)
      }
      await interviewer.getByTestId('pick-6').click()
      await expect.soft(face, `${where}: choosing another interviewer shows theirs`).toHaveAttribute('data-interviewer', '6')
      await expect.soft(interviewer.getByTestId('stage-photo'), `${where}: with their photograph`).toHaveAttribute('src', stillOf(6))
      if (WITH_CLIPS) await expect.soft(interviewer, `${where}: and they speak`).toHaveAttribute('data-speaking', 'true')
      await page.waitForTimeout(1500)
      await interviewer.scrollIntoViewIfNeeded()
      await settle(page)
      await scene.screenshot({ path: path.join(SHOTS_DIR, `home-video-section-speaking-${vp.name}.png`) })
      await stopIfPlaying(interviewer)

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
