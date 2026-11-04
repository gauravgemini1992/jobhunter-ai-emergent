// Admin → Applications, in a real browser, against the REAL gate, the REAL activity route and a scratch database.
//
// What is checked: an empty database shows the empty state and four zeros; seeded Apply-made records show up as the right counts and
// people for 24 hours / 7 days / 30 days / all time (hand-added records are left out); the top companies and sources, the 14 day bars
// (cut in the browser's time zone, here India) and the most recent applies are right; people are masked and no raw id, e-mail address,
// job description or note reaches the page or the report; text typed into a job title is shown as text, never run; Refresh picks up a
// new apply without a reload; the menu names the page and lights only it; the page fits a phone.
// What the gate does in every case (verified addresses, strict and compatibility modes, forged identities) and that the route sits
// inside the one guard is tested without a browser in tests/security/admin-authorization.mjs; the counting itself in
// tests/admin/apply-activity.mjs.
//
// RUNNING IT: needs the stubbed-auth copy of the app, a scratch MongoDB, and the stub user named on the Render list:
//   MONGO_URL=mongodb://127.0.0.1:27018 DB_NAME=ncj_applies_e2e_$RANDOM ADMIN_USER_IDS=user_test E2E_PORT=3416 \
//     bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/admin-applications-page.spec.js
// It skips itself without sign-in or without MONGO_URL / DB_NAME. It drops its scratch database when it finishes.
import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'
import { MongoClient } from 'mongodb'
import { TERMS_VERSION } from '../../services/users/consent-wording.js'

const CAN_RUN = !!process.env.CLERK_TESTING_TOKEN || process.env.E2E_AUTH_BYPASS === '1'
const HAS_DB = !!process.env.MONGO_URL && /^ncj_[a-z]+_e2e_/.test(process.env.DB_NAME || '')
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR || ''

const HOUR = 3600e3
const DAY = 24 * HOUR
const IST = 330 // minutes east of UTC: the browser below is set to India, so the page sends tz=330
const ago = (ms) => new Date(Date.now() - ms).toISOString()

// Raw ids and text that must never appear on the page or in the report.
const USERS = { a: 'user_2eAAAAAAAAAAAAAAAAAA1111', b: 'user_2eBBBBBBBBBBBBBBBBBB2222', c: 'user_2eCCCCCCCCCCCCCCCCCC3333', manual: 'user_2eMANUALMANUALMANUAL9999', manual2: 'user_2eMANUALTWOMANUALTWO8888' }
const NEVER = [...Object.values(USERS), 'owner@example.com', 'SECRET_JOB_DESCRIPTION', 'SECRET_NOTE', 'https://secret.example/apply', 'bob.smith@example.com', 'test@example.com', 'user_test']
// (the owner's own address is shown in the side menu, outside this page's content, so the page check below leaves that one out)
const NEVER_ON_PAGE = NEVER.filter(x => x !== 'test@example.com')

const heavy = { job_description: 'SECRET_JOB_DESCRIPTION '.repeat(50), notes: [{ text: 'SECRET_NOTE' }], url: 'https://secret.example/apply', email: 'owner@example.com', stage: 'preparing', links: { resumeVersionId: 'r1' } }
let n = 0
const apply = (userKey, company, role, sourceId, msAgo) => ({ id: `app_${++n}`, userId: USERS[userKey], company, role, job_source: sourceId, source: sourceId, job_key: `${sourceId}:${n}`, job_external_id: String(n), createdAt: ago(msAgo), ...heavy })
// Away from every window edge, so the real clock cannot flip a count while the test runs.
const SEED = [
  apply('a', 'Acme Robotics', 'Backend Engineer', 'direct:greenhouse:acme', 2 * HOUR),
  apply('a', 'ACME  Robotics', 'Platform Engineer', 'direct:greenhouse:acme', 5 * HOUR),
  apply('b', 'Globex', '<img src=x onerror="window.__pwned=1"> Hacker bob.smith@example.com', 'adzuna', 9 * HOUR),
  apply('b', 'Acme Robotics', 'SRE', 'direct:greenhouse:acme', 3 * DAY),
  apply('c', 'Initech', 'QA Lead', 'direct:workday:initech', 5 * DAY),
  apply('a', 'Globex', 'Product Manager', 'adzuna', 20 * DAY),
  apply('c', 'Hooli', 'Data Analyst', 'direct:lever:hooli', 26 * DAY),
  apply('b', 'Pied Piper', 'Compression Engineer', 'direct:ashby:piedpiper', 45 * DAY), // outside the 30 day window: only in "all time"
]
// Hand-added rows have no job key. They belong to two different people on purpose: the real unique index on {userId, job_key} treats
// "no job key" as one value per person, so a second hand-added row for the same person is refused by the database itself.
const MANUAL = [
  { id: 'manual_1', userId: USERS.manual, company: 'Hand Added Ltd', role: 'Founder', stage: 'saved', job_key: null, job_source: null, createdAt: ago(HOUR), ...heavy },
  { id: 'manual_2', userId: USERS.manual2, company: 'Hand Added Ltd', role: 'CEO', stage: 'saved', createdAt: ago(2 * HOUR), ...heavy },
]

let client
let db

test.describe('Admin → Applications', () => {
  test.skip(!CAN_RUN, 'Needs sign-in: E2E_AUTH_BYPASS=1 with the stubbed-auth harness (scripts/e2e/stubbed-auth-harness.sh).')
  test.skip(!HAS_DB, 'Needs MONGO_URL and DB_NAME=ncj_<name>_e2e_<something> for a scratch database; it is dropped afterwards.')
  test.describe.configure({ mode: 'serial', timeout: 180000 })
  test.use({ timezoneId: 'Asia/Kolkata' })

  test.beforeAll(async () => {
    client = await new MongoClient(process.env.MONGO_URL).connect()
    db = client.db(process.env.DB_NAME)
    await db.dropDatabase()
  })
  test.afterAll(async () => {
    try { await db?.dropDatabase() } catch { /* nothing to clean */ }
    await client?.close()
  })

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem('nova.tour.dashboard-v3', 'done')
        localStorage.setItem('ncj_boot_completed_v1', '1')
        localStorage.setItem('ncj_cookie_consent_v1', JSON.stringify({ essential: true, analytics: false, marketing: false, at: new Date().toISOString() }))
      } catch { /* storage unavailable */ }
    })
    // The dashboard shell asks for a career brief that the server writes with an AI service. This page does not use it, so the browser is
    // answered here and the server is never asked: no outbound call is made while this spec runs.
    await page.route('**/api/hero-brief**', (route) => route.fulfill({ status: 503, json: { error: 'answered by this spec, not by the server' } }))
    // The welcome step: the admin has done it, so it stays out of the way.
    await page.route('**/api/me/profile', (route) => route.fulfill({ json: { ok: true, profile: { needs_welcome: false, full_name: 'Test Admin', name_suggestion: 'Test Admin', phone: null, email: 'test@example.com', terms: { accepted: true, version: TERMS_VERSION, accepted_at: new Date().toISOString(), current_version: TERMS_VERSION }, offers: { granted: false, at: null, wording_version: null }, first_seen_at: new Date().toISOString(), last_seen_at: new Date().toISOString() } } }))
  })

  async function open(page) {
    await page.goto('/admin/applications', { waitUntil: 'domcontentloaded', timeout: 120000 })
    await expect(page.getByTestId('applies-tile-all')).toBeVisible({ timeout: 120000 })
  }
  async function shot(page, name) {
    if (!SHOT_DIR) return
    fs.mkdirSync(SHOT_DIR, { recursive: true })
    await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage: true })
  }
  const call = (page, method, url, body) => page.evaluate(async ({ method, url, body }) => {
    const r = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' })
    return { status: r.status, body: await r.json().catch(() => null) }
  }, { method, url, body })
  const counts = async (page) => ({
    d1: await page.getByTestId('applies-count-24h').innerText(), d7: await page.getByTestId('applies-count-7d').innerText(),
    d30: await page.getByTestId('applies-count-30d').innerText(), all: await page.getByTestId('applies-count-all').innerText(),
  })

  test('an empty database shows the empty state and four zeros', async ({ page }) => {
    await open(page)
    await expect(page.getByRole('heading', { name: 'Applications', exact: true })).toBeVisible()
    expect(await counts(page)).toEqual({ d1: '0', d7: '0', d30: '0', all: '0' })
    await expect(page.getByTestId('applies-empty')).toContainText('No applies yet')
    await expect(page.getByTestId('applies-recent')).toHaveCount(0)
    await expect(page.getByTestId('applies-footnote')).toContainText('first time a person opens Apply')
    await expect(page.getByTestId('applies-error')).toHaveCount(0)
  })

  test('Refresh picks up new applies without a reload, and hand-added applications are not counted', async ({ page }) => {
    await open(page)
    await db.collection('applications').insertMany([...SEED, ...MANUAL].map(d => ({ ...d })))
    await page.getByTestId('applies-refresh').click()
    await expect(page.getByTestId('applies-count-all')).toHaveText('8', { timeout: 30000 })
    expect(await counts(page)).toEqual({ d1: '3', d7: '5', d30: '7', all: '8' })
    await expect(page.getByTestId('applies-empty')).toHaveCount(0)
    // people: 24 h = a, b (2); 7 d = a, b, c (3); 30 d = a, b, c (3); all time = a, b, c (3)
    await expect(page.getByTestId('applies-people-24h')).toContainText('2 people')
    await expect(page.getByTestId('applies-people-7d')).toContainText('3 people')
    await expect(page.getByTestId('applies-people-30d')).toContainText('3 people')
    await expect(page.getByTestId('applies-people-all')).toContainText('3 people')
    await shot(page, 'admin-applications-desktop')
  })

  test('top companies and sources, the 14 day bars and the recent list are right', async ({ page }) => {
    await open(page)
    const companies = page.getByTestId('applies-company-row')
    await expect(companies.first()).toContainText('Acme Robotics')
    await expect(companies.first()).toContainText('3') // "Acme Robotics" and "ACME  Robotics" are one company
    await expect(companies.filter({ hasText: 'Pied Piper' })).toHaveCount(0) // 45 days old: outside the 30 day lists
    await expect(companies.filter({ hasText: 'Hand Added' })).toHaveCount(0)
    const sources = page.getByTestId('applies-source-row')
    await expect(sources.first()).toContainText('direct:greenhouse') // 3 applies, whichever company
    await expect(sources.filter({ hasText: 'adzuna' })).toContainText('2')

    const bars = page.getByTestId('applies-day-row')
    await expect(bars).toHaveCount(14)
    await expect(bars.last()).toContainText('(today)')
    // Today in India: the three applies of the last 9 hours are on today's or yesterday's Indian calendar day; the sum of today and
    // the day before is at least 3 and the bars in the last 7 days add up to the 7 day count minus nothing older
    const nums = await bars.evaluateAll(els => els.map(e => Number(e.lastElementChild.textContent)))
    expect(nums.reduce((a, b) => a + b, 0), 'every 30 day apply that is newer than 14 days is on a bar (7 days: 5, 14 days: 5, none between 14 and 30 days are drawn)').toBe(5)
    expect(nums.slice(-2).reduce((a, b) => a + b, 0), 'the 9 newest hours land on today or yesterday (India)').toBeGreaterThanOrEqual(3)

    const recent = page.getByTestId('applies-recent-row')
    await expect(recent).toHaveCount(7) // 7 applies in the last 30 days; the 45 day old one and the two hand-added ones are not here
    await expect(recent.first()).toContainText('Acme Robotics')
    await expect(recent.first()).toContainText('Backend Engineer')
    await expect(recent.first()).toContainText('direct:greenhouse')
    await expect(recent.first()).toContainText('user_2eA…1111') // first 8 and last 4 characters of the id
    await expect(recent.filter({ hasText: 'Hand Added' })).toHaveCount(0)
  })

  test('no raw id, address, description or note on the page or in the report; typed markup is shown as text', async ({ page }) => {
    await open(page)
    const text = await page.getByTestId('admin-applications-page').innerText()
    for (const raw of NEVER_ON_PAGE) expect(text, `the page must not show ${raw}`).not.toContain(raw)
    // a job title with markup and an address: shown as text, the address blanked, and nothing ran
    await expect(page.getByTestId('applies-recent-row').filter({ hasText: 'Hacker' })).toContainText('<img src=x onerror="window.__pwned=1"> Hacker ***@***')
    expect(await page.evaluate(() => window.__pwned === undefined)).toBe(true)
    await expect(page.locator('img[src="x"]')).toHaveCount(0)

    const res = await call(page, 'GET', '/api/admin/applications/activity?tz=330')
    expect(res.status).toBe(200)
    expect(res.body.tz_offset_minutes).toBe(330)
    expect(res.body.counts).toMatchObject({ last_24h: 3, last_7d: 5, last_30d: 7, all_time: 8 })
    expect(res.body.recent).toHaveLength(7)
    const json = JSON.stringify(res.body)
    for (const raw of NEVER) expect(json, `the report must not contain ${raw}`).not.toContain(raw)
    // a nonsense offset is cleaned to UTC, and a write method is not served
    expect((await call(page, 'GET', '/api/admin/applications/activity?tz=banana')).body.tz_offset_minutes).toBe(0)
    expect((await call(page, 'GET', '/api/admin/applications/activity?tz=99999')).body.tz_offset_minutes).toBe(840)
    const post = await call(page, 'POST', '/api/admin/applications/activity', { job_key: 'x:1', userId: 'user_x', createdAt: new Date().toISOString() })
    expect(post.status).toBeGreaterThanOrEqual(400)
    expect(await db.collection('applications').countDocuments({})).toBe(SEED.length + MANUAL.length)
  })

  test('the menu names the page and lights only it', async ({ page }) => {
    await open(page)
    const menu = page.locator('aside', { hasText: 'Control Center' })
    const mine = menu.getByRole('link', { name: 'Applications', exact: true })
    const config = menu.getByRole('link', { name: 'Applications Config', exact: true })
    await expect(mine).toBeVisible()
    await expect(mine.locator('div').first()).toHaveClass(/text-purple-200/)
    await expect(config.locator('div').first()).not.toHaveClass(/text-purple-200/)
    // and the other way round
    await config.click()
    await expect(page).toHaveURL(/\/admin\/applications-config$/, { timeout: 120000 })
    await expect(menu.getByRole('link', { name: 'Applications', exact: true }).locator('div').first()).not.toHaveClass(/text-purple-200/)
    await expect(menu.getByRole('link', { name: 'Applications Config', exact: true }).locator('div').first()).toHaveClass(/text-purple-200/)
  })

  test('the page fits a phone with nothing sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page)
    await expect(page.getByTestId('applies-recent-row').first()).toBeVisible()
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(wide, 'no sideways scroll at 390 px').toBeLessThanOrEqual(1)
    await shot(page, 'admin-applications-phone')
  })
})
