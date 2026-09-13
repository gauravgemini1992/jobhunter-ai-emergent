// Step 6 — External Career Portal Workspace regression test.
//
// Verifies, in a real browser executing the real, unmodified production
// page code: popup-blocked handling is honest (never claims the portal
// opened when the browser didn't actually give back a window handle), the
// Return-experience prompt appears once the portal has genuinely opened,
// and the "Recently Viewed" sidebar — the one direct-external-navigation
// path this Step 6 audit actually found and fixed — now goes through the
// Application Command Center like every other entry point instead of
// linking straight to the employer's site.
//
// Every network call is intercepted by page.route() and answered by a
// small stateful fake here — this never depends on a live backend, MongoDB,
// or a real job/application record, only on the real client-side React code
// in app/(dashboard)/jobs/page.jsx and app/(dashboard)/applications/[id]/page.jsx.
//
// LIMITATION, stated plainly rather than glossed over — the same one
// tests/e2e/application-command-center.spec.js already documents: /jobs and
// /applications are Clerk-protected (middleware.js's isProtectedRoute), and
// this sandbox has no Clerk test-mode bypass configured and no egress to
// Clerk's hosted handshake endpoint. This is a pre-existing environment
// constraint, not something Step 6 introduced. Per this repo's established
// convention, this spec self-skips with a clear reason when no
// CLERK_TESTING_TOKEN is configured, rather than failing noisily on an auth
// redirect that has nothing to do with the code under test. Wire up a Clerk
// testing token (https://clerk.com/docs/testing/playwright) in an
// environment whose egress allows reaching Clerk to actually execute this.
import { test, expect } from '@playwright/test'

const HAS_TEST_AUTH = !!process.env.CLERK_TESTING_TOKEN

const APP_ID = 'app-e2e-portal-1'
const PORTAL_URL = 'https://boards.greenhouse.io/nimbus/jobs/e2e-portal-1'
const JOB = {
  source: 'greenhouse', external_id: 'e2e-portal-1', title: 'Staff Engineer',
  company: 'Nimbus Systems', location: 'Remote', url: PORTAL_URL,
  match: 88, badges: [], posted_age_days: 1, is_favorite: false,
  application_id: null, application_stage: null,
}
const STAGE_LABELS = { saved: 'Saved', preparing: 'Preparing', application_started: 'Application Started', applied: 'Applied' }
const STAGES = ['saved', 'preparing', 'application_started', 'applied']

function baseApp(overrides = {}) {
  return {
    id: APP_ID, userId: 'user_e2e', stage: 'preparing', status: 'saved',
    company: JOB.company, role: JOB.title, url: JOB.url, source: JOB.source,
    job_source: JOB.source, job_external_id: JOB.external_id, application_method: 'external_portal',
    links: {}, notes: [], snapshot: null, reminders: [], timeline: [],
    applied_at: null, application_started_at: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

async function routeCommon(page, app) {
  await page.route('**/api/jobs/saved-searches', route => route.fulfill({ json: { items: [] } }))
  await page.route('**/api/jobs/recently-viewed', route =>
    route.request().method() === 'GET' ? route.fulfill({ json: { items: [] } }) : route.fulfill({ json: { ok: true } }))
  await page.route('**/api/resume/list', route => route.fulfill({ json: { items: [] } }))
  await page.route('**/api/ats/list', route => route.fulfill({ json: { items: [] } }))
  await page.route('**/api/applications/config', route => route.fulfill({ json: { version: 'v3.1.7', stages: STAGES, stage_labels: STAGE_LABELS } }))
  await page.route(`**/api/applications/${APP_ID}`, route => route.fulfill({ json: { ...app, intelligence: null, timeline: app.timeline, reminders: app.reminders, documents: [] } }))
}

test.describe('External Career Portal Workspace', () => {
  test.skip(!HAS_TEST_AUTH, 'Requires a Clerk testing token (CLERK_TESTING_TOKEN) to reach the protected /jobs and /applications routes — not configured in this environment. See file header.')

  test('a blocked popup is never recorded as a successful launch', async ({ page }) => {
    const app = baseApp()
    let launchCallCount = 0
    await routeCommon(page, app)
    // Simulate the browser blocking window.open — the most common real
    // cause (a popup blocker), and functionally identical from the app's
    // point of view to a mobile browser that doesn't support new tabs.
    await page.addInitScript(() => { window.open = () => null })
    await page.route(`**/api/applications/${APP_ID}/launch`, async route => {
      launchCallCount += 1
      await route.fulfill({ json: { application: app, url: app.url } })
    })

    await page.goto(`/applications/${APP_ID}`)
    await expect(page.getByText('Nimbus Systems')).toBeVisible({ timeout: 10000 })

    await page.getByRole('button', { name: /open employer application/i }).first().click()

    await expect(page.getByText('Your browser blocked the employer application window.')).toBeVisible({ timeout: 5000 })
    // The Core Product Rule extended to Step 6: never claim success the
    // browser didn't actually deliver. No launch call, no stage change.
    expect(launchCallCount, 'a blocked popup must never reach the server launch endpoint at all').toBe(0)
    await expect(page.getByText('Application Started', { exact: true })).not.toBeVisible()

    // The retry banner's own button uses the exact same handler — still
    // blocked (window.open is still stubbed to return null), so it stays
    // honest on a second attempt too rather than succeeding by luck.
    await page.getByRole('button', { name: /open employer application/i }).last().click()
    expect(launchCallCount).toBe(0)
  })

  test('a genuine launch shows the Return-experience prompt and records the event', async ({ page }) => {
    const app = baseApp()
    let launchCallCount = 0
    let openedUrl = null
    await routeCommon(page, app)
    await page.addInitScript(() => { window.open = (url) => { window.__openedUrl = url; return { closed: false } } })
    await page.route(`**/api/applications/${APP_ID}/launch`, async route => {
      launchCallCount += 1
      app.stage = 'application_started'
      app.application_started_at = new Date().toISOString()
      app.timeline = [...app.timeline, { id: 't1', type: 'external_portal_opened', detail: 'Opened the employer application in a new tab.', at: new Date().toISOString() }]
      await route.fulfill({ json: { application: app, url: app.url } })
    })

    await page.goto(`/applications/${APP_ID}`)
    await expect(page.getByText('Nimbus Systems')).toBeVisible({ timeout: 10000 })
    await page.getByRole('button', { name: /open employer application/i }).first().click()

    openedUrl = await page.evaluate(() => window.__openedUrl)
    expect(openedUrl, 'the client opens the URL already on the ownership-checked application record').toBe(PORTAL_URL)
    expect(launchCallCount).toBe(1)

    // Return-experience (section 7): reload as if the candidate came back
    // from the employer's tab, and confirm the prompt is there.
    await page.reload()
    await expect(page.getByText('Application Started', { exact: true }).first()).toBeVisible({ timeout: 10000 })
    await expect(page.getByText('Did you complete the employer application?')).toBeVisible()
    await expect(page.getByRole('button', { name: /^mark as applied$/i }).first()).toBeVisible()
    await expect(page.getByRole('button', { name: /^not yet$/i })).toBeVisible()

    // Choosing "Not yet" keeps Application Started — no server call at all.
    await page.getByRole('button', { name: /^not yet$/i }).click()
    await expect(page.getByText('Application Started', { exact: true }).first()).toBeVisible()
  })

  test('Recently Viewed no longer links straight to the employer site', async ({ page }) => {
    // Step 6 audit fix under test: this list used to be a raw <a
    // href={r.url} target="_blank"> — the one direct-external-navigation
    // path this audit found outside the Workspace. It must now behave
    // exactly like the main "Apply"/"Continue Application" button.
    let applyCallCount = 0
    await page.addInitScript(() => { window.__openedUrls = []; window.open = (url) => { window.__openedUrls.push(url); return { closed: false } } })
    await page.route('**/api/jobs/saved-searches', route => route.fulfill({ json: { items: [] } }))
    await page.route('**/api/jobs/recently-viewed', route =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: { items: [{ external_id: JOB.external_id, title: JOB.title, company: JOB.company, url: JOB.url, source: JOB.source }] } })
        : route.fulfill({ json: { ok: true } }))
    await page.route('**/api/jobs/search**', route => route.fulfill({
      json: { items: [], pagination: { page: 1, page_size: 20, total_pages: 1, total_found: 0, has_next: false, has_prev: false }, _meta: { cache: 'miss', search_time_ms: 5, skipped_providers: [] } },
    }))
    await page.route('**/api/applications/apply', async route => {
      applyCallCount += 1
      await route.fulfill({ json: { application: baseApp({ stage: 'preparing' }), created: true } })
    })

    await page.goto('/jobs')
    const recentEntry = page.getByRole('button', { name: new RegExp(JOB.title, 'i') })
    await expect(recentEntry).toBeVisible({ timeout: 10000 })
    await recentEntry.click()

    await expect(page).toHaveURL(new RegExp(`/applications/${APP_ID}$`), { timeout: 10000 })
    expect(applyCallCount, 'clicking a Recently Viewed entry goes through the real apply endpoint').toBe(1)
    const openedUrls = await page.evaluate(() => window.__openedUrls)
    expect(openedUrls, 'Recently Viewed must never open the employer URL directly — only the Workspace\'s own action does that').toEqual([])
  })
})
