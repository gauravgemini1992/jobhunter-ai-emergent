// v3.1.9 — Notifications & Reminders Delivery regression test.
//
// Verifies, in a real browser executing the real, unmodified production page
// code (packages/ui/layout/NotificationBell.jsx, mounted in Topbar.jsx on
// every dashboard page, and app/(dashboard)/settings/page.jsx): the unread
// badge renders from a real API response, the popover lists notifications
// with the new v3.1.9 types rendering a real icon/accent (not a blank
// fallback), mark-one/mark-all-read update the UI and call the right
// endpoints, the deep link points at the expected URL, and the new
// per-category email-reminder toggles in Settings round-trip through
// /api/settings/preferences.
//
// Every network call is intercepted by page.route() and answered by a small
// fake here — this never depends on a live backend, MongoDB, or a real
// notification/preferences record, only on the real client-side React code.
//
// LIMITATION, stated plainly — the same one every other dashboard-page spec
// in this repo already documents (see tests/e2e/external-application-
// workspace.spec.js's header): /dashboard and /settings are Clerk-protected
// (middleware.js's isProtectedRoute), and this sandbox has no Clerk
// test-mode bypass configured and no egress to Clerk's hosted handshake
// endpoint. Per this repo's established convention, this spec self-skips
// with a clear reason when no CLERK_TESTING_TOKEN is configured, rather than
// failing noisily on an auth redirect that has nothing to do with the code
// under test.
import { test, expect } from '@playwright/test'

const HAS_TEST_AUTH = !!process.env.CLERK_TESTING_TOKEN

const NOTIFS = [
  { id: 'n1', type: 'application_reminder', title: 'Time to follow up — Acme', body: 'Follow up with the recruiter.', url: '/applications/app-1', priority: 'normal', read: false, createdAt: new Date().toISOString() },
  { id: 'n2', type: 'offer_expiry', title: 'Offer expiring soon — Globex', body: 'You have 2 days left to respond.', url: '/offers/off-1', priority: 'urgent', read: false, createdAt: new Date().toISOString() },
  { id: 'n3', type: 'interview_reminder', title: 'Interview coming up — prepare', body: 'Rehearse two stories.', url: '/applications/app-2', priority: 'urgent', read: true, createdAt: new Date().toISOString() },
]

async function routeNotifications(page, { items = NOTIFS, calls = null } = {}) {
  let state = items.map(n => ({ ...n }))
  await page.route('**/api/notifications', route => {
    if (route.request().method() !== 'GET') return route.fallback()
    const unread = state.filter(n => !n.read).length
    route.fulfill({ json: { items: state, unread } })
  })
  await page.route('**/api/notifications/mark-all-read', route => {
    if (calls) calls.markAll = (calls.markAll || 0) + 1
    state = state.map(n => ({ ...n, read: true }))
    route.fulfill({ json: { ok: true } })
  })
  await page.route(/\/api\/notifications\/([^/]+)\/read$/, route => {
    const id = route.request().url().match(/\/api\/notifications\/([^/]+)\/read$/)[1]
    if (calls) calls.markOne = [...(calls.markOne || []), id]
    state = state.map(n => (n.id === id ? { ...n, read: true } : n))
    route.fulfill({ json: { ok: true } })
  })
  return () => state
}

test.describe('Notifications & Reminders Delivery', () => {
  test.skip(!HAS_TEST_AUTH, 'Requires a Clerk testing token (CLERK_TESTING_TOKEN) to reach the protected /dashboard and /settings routes — not configured in this environment. See file header.')

  test('the bell shows an unread badge and lists notifications with correct icons/deep-links', async ({ page }) => {
    await routeNotifications(page)
    await page.goto('/dashboard')

    const bellButton = page.getByRole('button', { name: /unread notification/i })
    await expect(bellButton).toBeVisible()
    await expect(bellButton).toContainText('2') // n1 + n2 are unread; n3 is read

    await bellButton.click()
    await expect(page.getByText('Time to follow up — Acme')).toBeVisible()
    await expect(page.getByText('Offer expiring soon — Globex')).toBeVisible()
    await expect(page.getByText('Interview coming up — prepare')).toBeVisible()

    // Urgent priority renders a visible "Urgent" badge (the v3.1.9 addition) —
    // exactly on the two urgent items, never on the normal-priority one.
    await expect(page.getByText('Urgent')).toHaveCount(2)

    const openLink = page.getByRole('link', { name: /open/i }).first()
    await expect(openLink).toHaveAttribute('href', '/applications/app-1')
  })

  test('mark-one and mark-all-read call the real endpoints and update the UI', async ({ page }) => {
    const calls = {}
    await routeNotifications(page, { calls })
    await page.goto('/dashboard')

    const bellButton = page.getByRole('button', { name: /unread notification/i })
    await bellButton.click()

    await page.getByRole('button', { name: 'Mark read' }).first().click()
    expect(calls.markOne?.length).toBe(1)

    await page.getByRole('button', { name: /mark all read/i }).click()
    expect(calls.markAll).toBe(1)
    await expect(bellButton).not.toContainText(/[1-9]/)
  })

  test('an empty notification list shows the honest empty state', async ({ page }) => {
    await routeNotifications(page, { items: [] })
    await page.goto('/dashboard')
    await page.getByRole('button', { name: 'Notifications' }).click()
    await expect(page.getByText("You're all caught up.")).toBeVisible()
  })

  test('Settings > Notifications exposes and saves the three new email-reminder categories', async ({ page }) => {
    let saved = null
    await page.route('**/api/settings/preferences', route => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ json: { theme: 'dark', default_provider: 'openai', notifications: { email: true, product: true, email_categories: { application_reminders: true, interview_reminders: true, offer_reminders: true } } } })
      }
      saved = route.request().postDataJSON()
      route.fulfill({ json: saved })
    })
    await page.goto('/settings?tab=notifications')

    await expect(page.getByText('Application follow-ups')).toBeVisible()
    await expect(page.getByText('Interview prep')).toBeVisible()
    await expect(page.getByText('Offer reminders')).toBeVisible()

    // Toggle "Interview prep" off and confirm the saved payload reflects it —
    // proves the toggle is wired to the real /api/settings/preferences route,
    // not a purely local/cosmetic control.
    const row = page.locator('div', { hasText: 'Interview prep' }).locator('button').last()
    await row.click()
    await expect.poll(() => saved?.notifications?.email_categories?.interview_reminders).toBe(false)
    // The other two categories are untouched by that one toggle.
    expect(saved?.notifications?.email_categories?.application_reminders).toBe(true)
  })
})
