// Admin → Users, in a real browser, against the REAL list, search, export and earlier-sign-ups routes and a scratch database.
//
// What is checked: the summary numbers, the three views, search by email / name / mobile / sign-in id, paging, the CSV download
// (its file name, what is in it, and that the download wrote an audit row), the two-step "Add earlier sign-ups" action with its
// failure message, and the page on a phone. What the routes do in detail is tested without a browser in tests/users/admin-user-data.test.mjs.
//
// RUNNING IT: needs the stubbed-auth copy of the app, a scratch MongoDB, and the stub user as an admin:
//   MONGO_URL=mongodb://127.0.0.1:27018 DB_NAME=ncj_users_e2e_$RANDOM ADMIN_USER_IDS=user_test E2E_PORT=3413 \
//     bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/admin-users-page.spec.js
// It skips itself without sign-in or without MONGO_URL / DB_NAME. It drops its scratch database when it finishes.
import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'
import { MongoClient } from 'mongodb'
import { TERMS_VERSION } from '../../services/users/consent-wording.js'

const CAN_RUN = !!process.env.CLERK_TESTING_TOKEN || process.env.E2E_AUTH_BYPASS === '1'
const HAS_DB = !!process.env.MONGO_URL && /^ncj_[a-z]+_e2e_/.test(process.env.DB_NAME || '')
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR || ''
const OFFERS_VERSION = 'offers-2026-11-03'

const day = 86400e3
const iso = (daysAgo) => new Date(Date.now() - daysAgo * day).toISOString()

function person(id, over = {}) {
  return {
    id, clerk_id: id, email: `${id}@example.com`, signin_name: null, full_name: null, phone: null,
    createdAt: iso(30), first_seen_at: iso(30), last_seen_at: iso(1), updatedAt: iso(1), visit_count: 3, source: 'app',
    terms: null, profile_completed_at: null, offers_consent: { granted: false, at: null, wording_version: null, source: null }, ...over,
  }
}
const confirmed = { terms: { version: TERMS_VERSION, accepted_at: iso(29) }, profile_completed_at: iso(29) }

const PEOPLE = [
  person('u_aarav', { email: 'aarav@example.com', full_name: 'Aarav Mehta', signin_name: 'Aarav M', phone: '+919812345678', visit_count: 7, ...confirmed, offers_consent: { granted: true, at: iso(29), wording_version: OFFERS_VERSION, source: 'welcome' } }),
  person('u_bina', { email: 'bina@example.com', full_name: 'Bina Shah', ...confirmed, offers_consent: { granted: false, at: iso(20), wording_version: OFFERS_VERSION, source: 'settings' } }),
  person('u_chen', { email: 'chen@example.com', signin_name: 'Chen Wei' }),
  person('u_dev', { email: 'dev@example.com', full_name: 'Dev Patel', phone: '+919876500000', ...confirmed }),
  person('u_esha', { email: 'esha@example.com', signin_name: 'Esha Roy', source: 'clerk_backfill', visit_count: 0 }),
]
// Sixty more, so the list has more than one page (fifty to a page). None has confirmed a name, so the named people stay five.
const FILLER = Array.from({ length: 60 }, (_, i) => person(`u_fill${String(i + 1).padStart(2, '0')}`, { email: `filler${String(i + 1).padStart(2, '0')}@example.com`, signin_name: `Filler Person ${i + 1}`, createdAt: iso(100 - i) }))
const TOTAL = PEOPLE.length + FILLER.length

let client
let db

test.describe('Admin → Users', () => {
  test.skip(!CAN_RUN, 'Needs sign-in: E2E_AUTH_BYPASS=1 with the stubbed-auth harness (scripts/e2e/stubbed-auth-harness.sh).')
  test.skip(!HAS_DB, 'Needs MONGO_URL and DB_NAME=ncj_<name>_e2e_<something> for a scratch database; it is dropped afterwards.')
  test.describe.configure({ mode: 'serial', timeout: 180000 })

  test.beforeAll(async () => {
    client = await new MongoClient(process.env.MONGO_URL).connect()
    db = client.db(process.env.DB_NAME)
    await db.dropDatabase()
    await db.collection('users').insertMany([...PEOPLE, ...FILLER].map((d) => ({ ...d })))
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
    // The page's own welcome step: the admin has done it, so it stays out of the way.
    await page.route('**/api/me/profile', (route) => route.fulfill({ json: { ok: true, profile: { needs_welcome: false, full_name: 'Test Admin', name_suggestion: 'Test Admin', phone: null, email: 'test@example.com', terms: { accepted: true, version: TERMS_VERSION, accepted_at: iso(1), current_version: TERMS_VERSION }, offers: { granted: false, at: null, wording_version: null }, first_seen_at: iso(1), last_seen_at: iso(0) } } }))
  })

  async function open(page) {
    await page.goto('/admin/users', { waitUntil: 'domcontentloaded', timeout: 120000 })
    await expect(page.getByTestId('users-table')).toBeVisible({ timeout: 120000 })
  }
  const rows = (page) => page.getByTestId('users-row')
  const search = async (page, text) => {
    await page.getByTestId('users-search').fill(text)
    await page.getByTestId('users-search-go').click()
  }
  async function shot(page, name) {
    if (!SHOT_DIR) return
    fs.mkdirSync(SHOT_DIR, { recursive: true })
    await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage: false })
  }

  test('shows the summary numbers, fifty to a page, and each person with their details', async ({ page }) => {
    await open(page)
    const summary = page.getByTestId('users-summary')
    await expect(summary.getByText('Signed in').locator('..')).toContainText(String(TOTAL))
    await expect(summary.getByText('Gave their name').locator('..')).toContainText('3')
    await expect(summary.getByText('Added a mobile').locator('..')).toContainText('2')
    await expect(summary.getByText('Said yes to offers').locator('..')).toContainText('1')
    await expect(summary.getByText('Welcome step pending').locator('..')).toContainText(String(TOTAL - 3))
    await expect(rows(page)).toHaveCount(50)
    await expect(page.getByTestId('users-range')).toHaveText(`Showing 1 to 50 of ${TOTAL}`)
    await shot(page, 'users-desktop')
  })

  test('search finds people by email, name, mobile number and sign-in id, and says so when nobody matches', async ({ page }) => {
    await open(page)
    await search(page, 'bina')
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page).first()).toContainText('Bina Shah')
    await expect(rows(page).first()).toContainText('bina@example.com')

    await search(page, 'Chen Wei') // a name from their sign-in, not confirmed by them
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page).first().locator('span[title*="not confirmed"]')).toHaveText('Chen Wei')
    await expect(rows(page).first()).toContainText('welcome step pending')

    await search(page, '98123')
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page).first()).toContainText('+919812345678')

    await search(page, 'u_esha')
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page).first()).toContainText('esha@example.com')

    await search(page, 'nobody-has-this-name')
    await expect(rows(page)).toHaveCount(0)
    await expect(page.getByText('Nobody matches this view')).toBeVisible()
  })

  test('the three views, and the summary cards that open them', async ({ page }) => {
    await open(page)
    await page.getByTestId('users-view-offers').click()
    await expect(rows(page)).toHaveCount(1)
    await expect(rows(page).first()).toContainText('Aarav Mehta')
    await expect(rows(page).first().getByText('Yes', { exact: true })).toBeVisible()
    await expect(page.getByTestId('users-view-offers')).toHaveAttribute('aria-pressed', 'true')

    await page.getByTestId('users-view-welcome').click()
    await expect(page.getByTestId('users-range')).toHaveText(`Showing 1 to 50 of ${TOTAL - 3} in this view`)

    await page.getByTestId('users-view-all').click()
    await expect(page.getByTestId('users-range')).toHaveText(`Showing 1 to 50 of ${TOTAL}`)

    await page.getByTestId('users-summary').getByText('Said yes to offers').click() // the card opens its own view
    await expect(rows(page)).toHaveCount(1)
  })

  test('pages through the list and goes back to the first page when the view changes', async ({ page }) => {
    await open(page)
    const next = page.getByTestId('users-page').getByRole('button', { name: /^Next$/ })
    const prev = page.getByTestId('users-page').getByRole('button', { name: /^Previous$/ })
    await expect(prev).toBeDisabled()
    await next.click()
    await expect(page.getByTestId('users-range')).toHaveText(`Showing 51 to ${TOTAL} of ${TOTAL}`)
    await expect(rows(page)).toHaveCount(TOTAL - 50)
    await expect(next).toBeDisabled()
    await prev.click()
    await expect(page.getByTestId('users-range')).toHaveText(`Showing 1 to 50 of ${TOTAL}`)

    await next.click()
    await expect(page.getByTestId('users-range')).toContainText('Showing 51')
    await page.getByTestId('users-view-welcome').click() // a new view starts again at the top
    await expect(page.getByTestId('users-range')).toContainText('Showing 1 to 50')
  })

  test('Download CSV hands over exactly the current view, and writes an audit row first', async ({ page }) => {
    await open(page)
    await db.collection('admin_audit_log').deleteMany({ action: 'users.export' })

    // the whole list
    const [all] = await Promise.all([page.waitForEvent('download'), page.getByTestId('users-download').click()])
    expect(all.suggestedFilename()).toMatch(/^ncj-users-\d{4}-\d{2}-\d{2}\.csv$/)
    const text = fs.readFileSync(await all.path(), 'utf8')
    expect(text.charCodeAt(0)).toBe(0xfeff) // a byte-order mark, so a spreadsheet reads the names correctly
    const lines = text.slice(1).split('\r\n').filter(Boolean)
    expect(lines).toHaveLength(TOTAL + 1) // header + everyone
    expect(lines[0]).toMatch(/^Email,Full name,/)
    expect(text).toContain('Aarav Mehta')
    expect(text).toContain('+919812345678')

    // just the people who said yes to offers
    await page.getByTestId('users-view-offers').click()
    await expect(rows(page)).toHaveCount(1)
    const [yes] = await Promise.all([page.waitForEvent('download'), page.getByTestId('users-download').click()])
    expect(yes.suggestedFilename()).toMatch(/^ncj-users-offers-\d{4}-\d{2}-\d{2}\.csv$/)
    const yesLines = fs.readFileSync(await yes.path(), 'utf8').slice(1).split('\r\n').filter(Boolean)
    expect(yesLines).toHaveLength(2)
    expect(yesLines[1]).toContain('aarav@example.com')

    const audit = await db.collection('admin_audit_log').find({ action: 'users.export' }).sort({ createdAt: 1 }).toArray()
    expect(audit.map((a) => [a.details.filter, a.details.rows])).toEqual([['all', TOTAL], ['offers', 1]])
    expect(audit[0].userId).toBe('user_test')
  })

  test('"Add earlier sign-ups" asks first, can be cancelled, and says plainly when the sign-in provider cannot be reached', async ({ page }) => {
    await open(page)
    const card = page.getByTestId('users-backfill')
    await card.getByTestId('users-backfill-start').click()
    await expect(card.getByText('This reads every person from the sign-in provider')).toBeVisible()
    await card.getByRole('button', { name: 'Cancel' }).click()
    await expect(card.getByTestId('users-backfill-start')).toBeVisible()

    // In this throwaway copy there is no sign-in provider behind the route, so the real route answers with its own failure message.
    await card.getByTestId('users-backfill-start').click()
    await card.getByTestId('users-backfill-confirm').click()
    await expect(card.getByTestId('users-backfill-problem')).toBeVisible({ timeout: 30000 })
    await expect(card.getByTestId('users-backfill-problem')).toContainText('could not be reached')
    await card.getByTestId('users-backfill-problem').getByRole('button', { name: 'Close' }).click()
    await expect(card.getByTestId('users-backfill-start')).toBeVisible()
    expect(await db.collection('users').countDocuments({})).toBe(TOTAL) // nothing was changed
  })

  test('"Add earlier sign-ups" reports what it did when it works', async ({ page }) => {
    await page.route('**/api/admin/users/backfill', (route) => route.fulfill({ json: { ok: true, seen: 12, created: 9, already_had: 3, no_email: 1, complete: true } }))
    await open(page)
    const card = page.getByTestId('users-backfill')
    await card.getByTestId('users-backfill-start').click()
    await card.getByTestId('users-backfill-confirm').click()
    await expect(card.getByTestId('users-backfill-result')).toContainText('Looked at 12 people: 9 added, 3 already in the list, 1 with no email on file.')
  })

  test('on a phone the table scrolls inside its card and the page does not stick out sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page)
    const box = await page.getByTestId('users-table').evaluate((table) => {
      const holder = table.parentElement
      const card = holder.closest('.glass, .glass-strong') || holder.parentElement
      const r = card.getBoundingClientRect()
      return { cardRight: r.right, holderScrolls: holder.scrollWidth > holder.clientWidth, width: window.innerWidth }
    })
    expect(box.cardRight).toBeLessThanOrEqual(box.width + 1)
    expect(box.holderScrolls).toBe(true)
    await shot(page, 'users-phone')
  })
})
