// The Resume Keyword Matcher, in a real browser (page: /tools/resume-keyword-matcher, tool: packages/tools/KeywordMatcher.jsx).
//
// What this checks, at phone and laptop sizes:
//   - the page opens with its heading, the privacy line, two empty boxes and the Compare / Try an example / Clear buttons;
//   - "Try an example" fills both boxes and shows an answer: how many terms the resume uses, the terms the posting has and the resume
//     lacks (Tableau, Looker ...), the terms the resume already has (SQL ...), and the line saying this is a word count and not an ATS score;
//   - the text the reader pastes never leaves the page: while Compare runs, no request is sent that carries a marker string pasted into
//     the boxes, and no write request (POST, PUT, PATCH, DELETE) is sent at all;
//   - empty or very short text gets a plain message instead of an answer; Clear empties the boxes and the answer;
//   - the boxes and the answer are marked data-clarity-mask (screen recordings hide them) and spell-check is off;
//   - the harness signs everyone in, so the gold button is the signed-in one ("Open the ATS check" to /ats); the signed-out button is
//     pinned by tests/tools/keyword-match.mjs;
//   - nothing runs off the side of the screen and no uncaught error is raised; a screenshot of each is saved for a human to look at.
//
// Run:  E2E_PORT=3121 bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/keyword-matcher.spec.js
//       MATCHER_SHOTS_DIR=<folder> chooses where the screenshots go.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, expect } from '@playwright/test'

test.describe.configure({ timeout: 240_000 }) // the first request compiles the page, which is slow in `next dev`

const SHOTS_DIR = process.env.MATCHER_SHOTS_DIR || path.join(os.tmpdir(), 'ncj-matcher-shots')
fs.mkdirSync(SHOTS_DIR, { recursive: true })
const CONSENT_KEY = 'ncj_cookie_consent_v1' // packages/ui/consent/CookieConsent.jsx
const SIZES = [{ name: 'phone-390x844', width: 390, height: 844 }, { name: 'laptop-1280x800', width: 1280, height: 800 }]
const PATH = '/tools/resume-keyword-matcher'

// In `next dev` the page can be drawn before React has attached its handlers, and a click that early does nothing. Click again until the
// answer shows (a second click is harmless: both buttons are repeatable).
async function clickUntilResult(page, testId) {
  await expect(async () => {
    await page.getByTestId(testId).click()
    await expect(page.getByTestId('kw-result')).toBeVisible({ timeout: 3000 })
  }).toPass({ timeout: 60_000 })
}

async function open(browser, vp) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } })
  await ctx.addInitScript(([key]) => {
    try { localStorage.setItem(key, JSON.stringify({ essential: true, analytics: false, marketing: false, at: new Date().toISOString() })) } catch {}
  }, [CONSENT_KEY])
  const page = await ctx.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(PATH, { waitUntil: 'domcontentloaded', timeout: 200_000 })
  await expect(page.getByTestId('keyword-matcher')).toBeAttached({ timeout: 90_000 })
  // `next dev` draws the page before React has attached to it, and text typed or a button pressed in that gap is lost. Wait until the boxes are live.
  await page.waitForFunction(() => {
    const box = document.getElementById('kw-resume')
    return !!box && Object.keys(box).some((k) => k.startsWith('__reactProps$'))
  }, null, { timeout: 120_000 })
  return { ctx, page, errors }
}

for (const vp of SIZES) {
  test(`example at ${vp.name}: the answer, the lists and the honest line`, async ({ browser }) => {
    const { ctx, page, errors } = await open(browser, vp)
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/Resume Keyword Matcher/i)
    await expect(page.getByTestId('kw-privacy')).toContainText(/stays on this page/i)
    await expect(page.getByLabel('Your resume', { exact: true })).toHaveValue('')
    await expect(page.getByLabel('The job description', { exact: true })).toHaveValue('')
    await expect(page.getByTestId('kw-result')).toHaveCount(0)

    await clickUntilResult(page, 'kw-example')
    const result = page.getByTestId('kw-result')
    await expect(result).toBeVisible()
    await expect(result.getByRole('heading', { level: 2 })).toContainText(/Your resume uses \d+ of the \d+ terms/)
    await expect(page.getByTestId('kw-coverage')).toContainText(/Keyword coverage: about \d+ percent\. This is a count of shared words, not an ATS score/)
    const missing = await page.getByTestId('kw-missing-chip').allInnerTexts()
    const found = await page.getByTestId('kw-found-chip').allInnerTexts()
    expect(missing.length).toBeGreaterThan(5)
    expect(found.length).toBeGreaterThan(5)
    for (const t of ['Tableau', 'Looker', 'BigQuery', 'Airflow', 'dbt']) expect(missing.some((x) => x.trim().startsWith(t))).toBe(true)
    for (const t of ['SQL', 'Python', 'Power BI', 'Excel', 'Snowflake']) expect(found.some((x) => x.trim().startsWith(t))).toBe(true)
    expect(found.some((x) => /you wrote: A\/B tests/.test(x))).toBe(true)

    // the gold button: the harness signs everyone in, so it is the signed-in one; the link beside it goes to the guide
    const gold = result.getByRole('link', { name: /Open the ATS check/ })
    await expect(gold).toBeVisible()
    expect(await gold.getAttribute('href')).toBe('/ats')
    const goldLook = await gold.evaluate((n) => { const cs = getComputedStyle(n); return { color: cs.color, line: cs.textDecorationLine } })
    expect(goldLook.color).toBe('rgb(26, 18, 0)')
    expect(goldLook.line).toBe('none')
    const guide = result.getByRole('link', { name: /How to use a posting/ })
    expect(await guide.getAttribute('href')).toBe('/blog/job-description-keywords-for-resume')
    await expect(page.getByTestId('kw-cta-note')).toContainText(/^\s*Start (free|without paying)/)
    expect((await page.getByTestId('kw-cta-note').innerText())).not.toMatch(/₹|\bINR\b/)

    // the chips are rows of tags: no indent, no marker, no extra gap above any of them (the page shell would add all three to a list)
    const lists = await page.evaluate(() => [...document.querySelectorAll('[data-testid="kw-result"] ul')].map((ul) => ({
      pad: getComputedStyle(ul).paddingLeft,
      marker: getComputedStyle(ul).listStyleType,
      offset: Math.round(ul.getBoundingClientRect().left - ul.previousElementSibling.getBoundingClientRect().left),
      margins: [...ul.children].map((li) => getComputedStyle(li).marginTop),
    })))
    expect(lists.length).toBeGreaterThanOrEqual(4)
    for (const l of lists) {
      expect(l.pad).toBe('0px')
      expect(l.marker).toBe('none')
      expect(l.offset).toBe(0)
      expect(l.margins.every((m) => m === '0px')).toBe(true)
    }

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBeLessThanOrEqual(1)
    await result.scrollIntoViewIfNeeded()
    await page.screenshot({ path: path.join(SHOTS_DIR, `matcher-example-${vp.name}.png`) })
    expect(errors).toEqual([])
    await ctx.close()
  })
}

test('what is pasted never leaves the page, and the boxes are hidden from screen recordings', async ({ browser }) => {
  const { ctx, page, errors } = await open(browser, SIZES[1])
  const MARKER = 'ZEBRA-MARKER-9137'
  const resume = `${MARKER} Analyst. Built dashboards in Power BI and wrote SQL against Snowflake every week for the finance and marketing teams, and presented the results to managers.`
  const job = `We need an analyst with SQL, Tableau and Looker experience to build dashboards for our finance team and present the results to stakeholders every single week of the year.`
  await page.getByLabel('Your resume', { exact: true }).fill(resume)
  await page.getByLabel('The job description', { exact: true }).fill(job)

  // everything the browser sends from here on, while Compare runs
  const sent = []
  page.on('request', (r) => sent.push({ method: r.method(), url: r.url(), body: r.postData() || '' }))
  await clickUntilResult(page, 'kw-compare')
  await page.waitForTimeout(1500)
  const carriesText = sent.filter((r) => r.url.includes(MARKER) || r.body.includes(MARKER) || decodeURIComponent(r.url).includes('Snowflake'))
  expect(carriesText).toEqual([])
  expect(sent.filter((r) => r.method !== 'GET' && r.method !== 'HEAD' && r.method !== 'OPTIONS').map((r) => `${r.method} ${r.url}`)).toEqual([])

  const missing = await page.getByTestId('kw-missing-chip').allInnerTexts()
  expect(missing.some((x) => x.trim().startsWith('Tableau'))).toBe(true)
  expect(missing.some((x) => x.trim().startsWith('Looker'))).toBe(true)

  for (const label of ['Your resume', 'The job description']) {
    const box = page.getByLabel(label, { exact: true })
    expect(await box.getAttribute('data-clarity-mask')).toBe('true')
    expect(await box.getAttribute('spellcheck')).toBe('false')
    expect(await box.getAttribute('autocomplete')).toBe('off')
  }
  expect(await page.getByTestId('kw-result-region').getAttribute('data-clarity-mask')).toBe('true')
  // nothing was written to the browser's own storage either (the consent choice set by the test is the only entry)
  const keys = await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)])
  expect(keys.filter((k) => k !== 'ncj_cookie_consent_v1' && !/^(clerk|__clerk|__session|__client|ncj_(ignore|ab|visit))/i.test(k))).toEqual([])
  expect(errors).toEqual([])
  await ctx.close()
})

test('too little text gets a plain message; Clear empties everything', async ({ browser }) => {
  const { ctx, page, errors } = await open(browser, SIZES[1])
  await expect(async () => {
    await page.getByTestId('kw-compare').click()
    await expect(page.getByTestId('kw-message')).toContainText(/Paste a little more of your resume/, { timeout: 3000 })
  }).toPass({ timeout: 60_000 })
  await page.getByLabel('Your resume', { exact: true }).fill('Python SQL Tableau '.repeat(10))
  await page.getByTestId('kw-compare').click()
  await expect(page.getByTestId('kw-message')).toContainText(/Paste a little more of the job description/)
  await expect(page.getByTestId('kw-result')).toHaveCount(0)
  await clickUntilResult(page, 'kw-example')
  await page.getByTestId('kw-clear').click()
  await expect(page.getByLabel('Your resume', { exact: true })).toHaveValue('')
  await expect(page.getByLabel('The job description', { exact: true })).toHaveValue('')
  await expect(page.getByTestId('kw-result')).toHaveCount(0)
  await expect(page.getByTestId('kw-message')).toHaveCount(0)
  expect(errors).toEqual([])
  await ctx.close()
})

test('the page itself: title, description, canonical, FAQ and the tools hub card', async ({ browser }) => {
  const { ctx, page } = await open(browser, SIZES[1])
  const title = await page.title()
  expect(title).toMatch(/Resume Keyword Matcher/)
  expect(title.length).toBeLessThanOrEqual(60)
  expect(await page.locator('link[rel="canonical"]').getAttribute('href')).toMatch(/\/tools\/resume-keyword-matcher$/)
  const desc = await page.locator('meta[name="description"]').getAttribute('content')
  expect(desc.length).toBeGreaterThanOrEqual(70)
  expect(desc.length).toBeLessThanOrEqual(165)
  await expect(page.getByRole('heading', { level: 2, name: 'FAQ' })).toBeAttached()
  await expect(page.getByRole('heading', { level: 2, name: 'What it does not do' })).toBeAttached()
  await page.goto('/tools', { waitUntil: 'domcontentloaded', timeout: 200_000 })
  const card = page.getByTestId('tools-hub-keyword-matcher')
  await expect(card).toBeVisible({ timeout: 90_000 })
  expect(await card.getAttribute('href')).toBe('/tools/resume-keyword-matcher')
  await ctx.close()
})
