// Admin → Admin Access, in a real browser, against the REAL gate, the REAL access-report route and a scratch database.
//
// What is checked: the page opens for the owner and says, in plain words, how the app decides who can open Admin; an old saved
// super-admin record is listed as granting NOTHING; no raw address or id reaches the page or the report; nobody can be added or
// promoted from the browser while the Render settings rule; the owner can clear an old record; the page fits a phone.
// What the gate does in every case (verified addresses, strict and compatibility modes, forged identities) is tested without a
// browser in tests/security/admin-authorization.mjs.
//
// RUNNING IT: needs the stubbed-auth copy of the app, a scratch MongoDB, and the stub user named on the Render list:
//   MONGO_URL=mongodb://127.0.0.1:27018 DB_NAME=ncj_access_e2e_$RANDOM ADMIN_USER_IDS=user_test E2E_PORT=3415 \
//     bash scripts/e2e/stubbed-auth-harness.sh tests/e2e/admin-access-page.spec.js
// It skips itself without sign-in or without MONGO_URL / DB_NAME. It drops its scratch database when it finishes.
import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'
import { MongoClient } from 'mongodb'
import { TERMS_VERSION } from '../../services/users/consent-wording.js'

const CAN_RUN = !!process.env.CLERK_TESTING_TOKEN || process.env.E2E_AUTH_BYPASS === '1'
const HAS_DB = !!process.env.MONGO_URL && /^ncj_[a-z]+_e2e_/.test(process.env.DB_NAME || '')
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR || ''

const STRAY = { userId: 'user_stray_1234567890', email: 'stray.person@example.com', role: 'super_admin', active: true, source: 'manual', createdAt: '2026-09-01T00:00:00.000Z' }
// Nothing below may appear in the report. (The signed-in person's own address is shown in the side menu, outside this page's content,
// so the page check leaves it out; the report check does not.) The built-in owner address must only ever appear masked.
const RAW_IN_REPORT = ['user_test', 'test@example.com', STRAY.userId, STRAY.email, 'stray.person', 'gaurav.gemini1992']
const RAW_ON_PAGE = ['user_test', STRAY.userId, STRAY.email, 'stray.person', 'gaurav.gemini1992']

let client
let db

test.describe('Admin → Admin Access', () => {
  test.skip(!CAN_RUN, 'Needs sign-in: E2E_AUTH_BYPASS=1 with the stubbed-auth harness (scripts/e2e/stubbed-auth-harness.sh).')
  test.skip(!HAS_DB, 'Needs MONGO_URL and DB_NAME=ncj_<name>_e2e_<something> for a scratch database; it is dropped afterwards.')
  test.describe.configure({ mode: 'serial', timeout: 180000 })

  test.beforeAll(async () => {
    client = await new MongoClient(process.env.MONGO_URL).connect()
    db = client.db(process.env.DB_NAME)
    await db.dropDatabase()
    await db.collection('admin_users').insertOne({ ...STRAY })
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
    // The welcome step: the admin has done it, so it stays out of the way.
    await page.route('**/api/me/profile', (route) => route.fulfill({ json: { ok: true, profile: { needs_welcome: false, full_name: 'Test Admin', name_suggestion: 'Test Admin', phone: null, email: 'test@example.com', terms: { accepted: true, version: TERMS_VERSION, accepted_at: new Date().toISOString(), current_version: TERMS_VERSION }, offers: { granted: false, at: null, wording_version: null }, first_seen_at: new Date().toISOString(), last_seen_at: new Date().toISOString() } } }))
  })

  async function open(page) {
    await page.goto('/admin/access', { waitUntil: 'domcontentloaded', timeout: 120000 })
    await expect(page.getByTestId('access-you')).toBeVisible({ timeout: 120000 })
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

  test('opens for the owner and says plainly how the app decides', async ({ page }) => {
    await open(page)
    await expect(page.getByRole('heading', { name: 'Who can open Admin' })).toBeVisible()
    await expect(page.getByTestId('access-you')).toContainText('You can open Admin')
    await expect(page.getByTestId('access-via')).toContainText('sign-in id is on the Render list')
    await expect(page.getByTestId('access-verified')).toHaveText('Yes')
    // The stub user is on the Render list by id and is not the owner address, so the page says "the owner and the Render list".
    await expect(page.getByTestId('access-mode-title')).toHaveText('Only the owner and the Render list can open Admin')
    await expect(page.getByTestId('access-render-list')).toContainText('use…')
    // The owner's own address is built in: shown masked, switched on, and part of the answer even though the Render list is separate.
    await expect(page.getByTestId('access-built-in')).toContainText('ga***92@gmail.com')
    await expect(page.getByTestId('access-built-in-badge')).toHaveText('In force')
    // The old saved record is the one thing worth the owner's attention; it is explained, not hidden.
    const findings = page.getByTestId('access-finding')
    await expect(findings.first()).toBeVisible()
    await expect(page.getByTestId('access-findings')).toContainText('ignored')
    await expect(page.getByTestId('access-findings')).not.toContainText('No admin list is set')
    await expect(page.getByTestId('access-footnote')).toContainText('cannot add or remove anyone, on purpose')
    await shot(page, 'admin-access-desktop')
  })

  test('an old saved super-admin record is listed as granting nothing, and no raw address or id is on the page', async ({ page }) => {
    await open(page)
    const records = page.getByTestId('access-record')
    await expect(records.first()).toBeVisible()
    const stray = records.filter({ hasText: 'Ignored: the owner address and the Render settings decide who can open Admin' })
    await expect(stray).toHaveCount(1)
    await expect(stray.getByTestId('access-record-grants')).toHaveText('Grants nothing')
    // None of the saved records can open Admin while the Render list rules.
    await expect(page.getByTestId('access-record-grants').filter({ hasText: 'Can open Admin' })).toHaveCount(0)
    const text = await page.getByTestId('admin-access-page').innerText()
    for (const raw of RAW_ON_PAGE) expect(text, `the page must not show ${raw}`).not.toContain(raw)
  })

  test('the report route masks every address and id', async ({ page }) => {
    await open(page)
    const res = await call(page, 'GET', '/api/admin/access-report')
    expect(res.status).toBe(200)
    expect(res.body.mode).toBe('settings_only')
    expect(res.body.you.via).toBe('settings_user_id')
    expect(res.body.settings).toMatchObject({ built_in_owner_on: true, built_in_owner_masked: ['ga***92@gmail.com'], others_on_render_list: 0 })
    const json = JSON.stringify(res.body)
    for (const raw of RAW_IN_REPORT) expect(json, `the report must not contain ${raw}`).not.toContain(raw)
  })

  test('nobody can be added or promoted from the browser while the Render list rules', async ({ page }) => {
    await open(page)
    const add = await call(page, 'POST', '/api/admin/users/add', { userId: 'user_new_person_1234', email: 'new.person@example.com', role: 'super_admin' })
    expect(add.body).toMatchObject({ ok: false, reason: 'roster_locked' })
    const promote = await call(page, 'PATCH', `/api/admin/users/${STRAY.userId}`, { role: 'super_admin' })
    expect(promote.body).toMatchObject({ ok: false, reason: 'roster_locked' })
    expect(await db.collection('admin_users').countDocuments({ userId: 'user_new_person_1234' })).toBe(0)
    // And the old record still grants nothing: it is the same person asking, and the page still says so.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('access-record-grants').filter({ hasText: 'Can open Admin' })).toHaveCount(0)
  })

  test('the owner can clear an old saved record, and the page then has nothing left to warn about', async ({ page }) => {
    await open(page)
    const gone = await call(page, 'DELETE', `/api/admin/users/${STRAY.userId}`)
    expect(gone.body).toMatchObject({ ok: true })
    await page.getByTestId('access-refresh').click()
    await expect(page.getByTestId('access-no-findings')).toBeVisible({ timeout: 30000 })
    await expect(page.getByTestId('access-record').filter({ hasText: 'Ignored' })).toHaveCount(0)
  })

  test('the menu names the page, and the page fits a phone with nothing sideways', async ({ page }) => {
    await open(page)
    await expect(page.getByRole('link', { name: 'Admin Access' })).toBeVisible()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.getByTestId('access-you')).toBeVisible({ timeout: 120000 })
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(wide, 'no sideways scroll at 390 px').toBeLessThanOrEqual(1)
    await shot(page, 'admin-access-phone')
  })
})
