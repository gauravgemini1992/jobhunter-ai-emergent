// Step 5 — Application Command Center regression test.
//
// Verifies the Core Product Rule end-to-end in a real browser executing the
// real, unmodified production page code: clicking Apply on a job in search
// results NEVER immediately opens the external employer portal. It creates
// an in-app application record and navigates into the Application
// Workspace; the portal only opens later, from an explicit "Open Employer
// Application" action there, and even then the flow requires a SEPARATE,
// explicit "Mark as Applied" confirmation before the application is
// considered Applied — never an automatic one just for opening the portal.
//
// Flow covered (per the Step 5 directive's own required E2E scope):
//   search -> click Apply -> Application Workspace -> Open Employer
//   Application ("Application Started", never faked as "Applied") ->
//   Mark as Applied (explicit user confirmation) -> Applications list ->
//   the application shows there with the real, non-fabricated stage.
//
// Every network call is intercepted by page.route() and answered by a
// small stateful fake here — this never depends on a live backend, MongoDB,
// or a real job/application record, only on the real client-side React
// code in app/(dashboard)/jobs/page.jsx and
// app/(dashboard)/applications/[id]/page.jsx and
// app/(dashboard)/applications/page.jsx.
//
// window.open is stubbed (recorded into window.__openedUrls) rather than
// left real, so opening the "external" employer portal never actually spawns
// a second browser tab/window in CI — the same kind of browser-API stub this
// repo's other E2E specs already use for SpeechRecognition/getUserMedia
// (see voice-route-cleanup.spec.js).
//
// LIMITATION, stated plainly rather than glossed over — same one
// tests/e2e/video-presence.spec.js and
// tests/e2e/interview-recording-integration.spec.js already document for
// every OTHER (dashboard) route: /jobs and /applications are Clerk-protected
// (middleware.js's isProtectedRoute), and this sandbox has no Clerk
// test-mode bypass configured and no egress to Clerk's hosted handshake
// endpoint. This is a pre-existing environment constraint, not something
// Step 5 introduced. Per this repo's established convention, this spec
// self-skips with a clear reason when no CLERK_TESTING_TOKEN is configured,
// rather than failing noisily on an auth redirect that has nothing to do
// with the Application Command Center code under test. Wire up a Clerk
// testing token (https://clerk.com/docs/testing/playwright) in an
// environment whose egress allows reaching Clerk to actually execute this.
import { test, expect } from '@playwright/test'

const HAS_TEST_AUTH = !!process.env.CLERK_TESTING_TOKEN

const JOB = {
  source: 'greenhouse', external_id: 'job-e2e-1', title: 'Senior Backend Engineer',
  company: 'Nimbus Systems', location: 'Remote', url: 'https://nimbus.example/careers/job-e2e-1',
  match: 82, badges: [], posted_age_days: 2, is_favorite: false,
  application_id: null, application_stage: null,
}
const APP_ID = 'app-e2e-1'

const STAGE_LABELS = { saved: 'Saved', preparing: 'Preparing', application_started: 'Application Started', applied: 'Applied' }
const STAGES = ['saved', 'preparing', 'application_started', 'applied']

async function installTestStubs(page) {
  await page.addInitScript(() => {
    window.__openedUrls = []
    window.open = (url) => { window.__openedUrls.push(url); return null }
  })
}

test.describe('Application Command Center — Apply flow', () => {
  test.skip(!HAS_TEST_AUTH, 'Requires a Clerk testing token (CLERK_TESTING_TOKEN) to reach the protected /jobs and /applications routes — not configured in this environment. See file header.')

  test('Apply never redirects externally; Workspace requires explicit confirmation before Applied', async ({ page }) => {
    await installTestStubs(page)

    // Stateful fake application record — mutated by the routes below exactly
    // like the real applicationsService would mutate the real document, so
    // this proves the PAGE's request/response wiring, not just that some
    // JSON came back.
    let app = null

    await page.route('**/api/jobs/saved-searches', route => route.fulfill({ json: { items: [] } }))
    await page.route('**/api/jobs/recently-viewed', route =>
      route.request().method() === 'GET' ? route.fulfill({ json: { items: [] } }) : route.fulfill({ json: { ok: true } }))
    await page.route('**/api/jobs/search**', route => route.fulfill({
      json: {
        items: [app ? { ...JOB, application_id: app.id, application_stage: app.stage } : JOB],
        pagination: { page: 1, page_size: 20, total_pages: 1, total_found: 1, has_next: false, has_prev: false },
        _meta: { cache: 'miss', search_time_ms: 5, skipped_providers: [] },
      },
    }))
    await page.route('**/api/resume/list', route => route.fulfill({ json: { items: [] } }))
    await page.route('**/api/ats/list', route => route.fulfill({ json: { items: [] } }))

    await page.route('**/api/applications/apply', async route => {
      const body = route.request().postDataJSON()
      if (!app) {
        app = {
          id: APP_ID, userId: 'user_e2e', stage: 'preparing', status: 'saved',
          company: body.job.company, role: body.job.title, url: body.job.url,
          source: body.job.source, job_source: body.job.source, job_external_id: body.job.external_id,
          links: {}, notes: [], snapshot: null, reminders: [], timeline: [],
          applied_at: null, application_started_at: null,
          createdAt: new Date().toISOString(),
        }
      }
      await route.fulfill({ json: { application: app, created: app.stage === 'preparing' && !app.application_started_at } })
    })
    await page.route('**/api/applications/config', route => route.fulfill({
      json: { version: 'v3.1.7', stages: STAGES, stage_labels: STAGE_LABELS },
    }))
    await page.route(`**/api/applications/${APP_ID}/stage`, async route => {
      const body = route.request().postDataJSON()
      const now = new Date().toISOString()
      app.stage = body.stage
      app.status = body.stage === 'applied' ? 'applied' : app.status
      if (body.stage === 'application_started' && !app.application_started_at) app.application_started_at = now
      if (body.stage === 'applied' && !app.applied_at) app.applied_at = now
      await route.fulfill({ json: app })
    })
    await page.route(`**/api/applications/${APP_ID}`, route => route.fulfill({ json: { ...app, intelligence: null, timeline: [], reminders: [], documents: [] } }))
    await page.route('**/api/applications', route =>
      route.request().method() === 'GET' ? route.fulfill({ json: { items: app ? [app] : [] } }) : route.continue())

    // ---- 1. Search results: click Apply ----
    await page.goto('/jobs')
    await expect(page.getByText('Senior Backend Engineer')).toBeVisible({ timeout: 10000 })

    const applyButton = page.getByRole('button', { name: /^apply$/i })
    await expect(applyButton).toBeVisible()
    await applyButton.click()

    // Core Product Rule: no external navigation happened from the click.
    await page.waitForTimeout(300)
    const openedAfterApplyClick = await page.evaluate(() => window.__openedUrls.length)
    expect(openedAfterApplyClick, 'clicking Apply must never itself open the external employer portal').toBe(0)

    // ---- 2. Landed on the Application Workspace ----
    await expect(page).toHaveURL(new RegExp(`/applications/${APP_ID}$`), { timeout: 10000 })
    await expect(page.getByText('Nimbus Systems')).toBeVisible()
    await expect(page.getByText('Preparing', { exact: true })).toBeVisible()

    // ---- 3. Open Employer Application -> "Application Started", not "Applied" ----
    const openPortalButton = page.getByRole('button', { name: /open employer application/i })
    await openPortalButton.click()

    await expect.poll(async () => page.evaluate(() => window.__openedUrls)).toEqual([JOB.url])
    await expect(page.getByText('Application Started', { exact: true })).toBeVisible({ timeout: 5000 })
    // The stage advanced, but nothing here claims the application was
    // actually submitted — that still requires the explicit button below.
    await expect(page.getByRole('button', { name: /^mark as applied$/i })).toBeVisible()

    // ---- 4. Explicit confirmation required for "Applied" ----
    const markAppliedButton = page.getByRole('button', { name: /^mark as applied$/i })
    await markAppliedButton.click()
    await expect(page.getByText('Already marked Applied', { exact: true })).toBeVisible({ timeout: 5000 })
    expect(app.applied_at, 'applied_at must be set only after the explicit Mark as Applied click').not.toBeNull()
    expect(app.application_started_at, 'the earlier application_started_at must survive, not be overwritten by the later applied_at').not.toBeNull()

    // ---- 5. Applications list reflects the real, non-fabricated stage ----
    await page.getByRole('button', { name: /all applications/i }).click()
    await expect(page).toHaveURL(/\/applications$/, { timeout: 10000 })
    await expect(page.getByText('Nimbus Systems')).toBeVisible({ timeout: 10000 })
    await expect(page.getByText('Applied', { exact: true }).first()).toBeVisible()
  })

  test('re-opening a job already applied to reuses the same application (no duplicate)', async ({ page }) => {
    await installTestStubs(page)
    let app = {
      id: APP_ID, userId: 'user_e2e', stage: 'application_started', status: 'applied',
      company: JOB.company, role: JOB.title, url: JOB.url, source: JOB.source,
      links: {}, notes: [], snapshot: null, applied_at: null, application_started_at: new Date().toISOString(),
      createdAt: new Date().toISOString(),
    }
    let applyCallCount = 0

    await page.route('**/api/jobs/saved-searches', route => route.fulfill({ json: { items: [] } }))
    await page.route('**/api/jobs/recently-viewed', route =>
      route.request().method() === 'GET' ? route.fulfill({ json: { items: [] } }) : route.fulfill({ json: { ok: true } }))
    await page.route('**/api/jobs/search**', route => route.fulfill({
      json: {
        items: [{ ...JOB, application_id: app.id, application_stage: app.stage }],
        pagination: { page: 1, page_size: 20, total_pages: 1, total_found: 1, has_next: false, has_prev: false },
        _meta: { cache: 'miss', search_time_ms: 5, skipped_providers: [] },
      },
    }))
    await page.route('**/api/applications/apply', async route => {
      applyCallCount += 1
      await route.fulfill({ json: { application: app, created: false } })
    })
    await page.route('**/api/applications/config', route => route.fulfill({ json: { version: 'v3.1.7', stages: STAGES, stage_labels: STAGE_LABELS } }))
    await page.route(`**/api/applications/${APP_ID}`, route => route.fulfill({ json: { ...app, intelligence: null, timeline: [], reminders: [], documents: [] } }))
    await page.route('**/api/resume/list', route => route.fulfill({ json: { items: [] } }))
    await page.route('**/api/ats/list', route => route.fulfill({ json: { items: [] } }))

    await page.goto('/jobs')
    // A job already applied to is labeled to reflect that — never a bare
    // "Apply" that would look like starting over.
    const continueButton = page.getByRole('button', { name: /continue application/i })
    await expect(continueButton).toBeVisible({ timeout: 10000 })
    await continueButton.click()

    await expect(page).toHaveURL(new RegExp(`/applications/${APP_ID}$`), { timeout: 10000 })
    expect(applyCallCount, 'clicking Continue Application still calls the real apply endpoint (server-side re-check), not a client-side shortcut').toBe(1)
  })
})
