// Sept 2026 "FINAL INTERVIEW + ADMIN ACCESS FIX" directive, Section 6/9 —
// admin nav-visibility regression test.
//
// BUG FOUND (this investigation): packages/ui/layout/Sidebar.jsx and
// MobileNav.jsx both mapped NAV_GROUPS UNCONDITIONALLY — the "Admin" nav
// item rendered for every signed-in user, admin or not. `/admin` itself was
// always correctly server-side gated (app/(dashboard)/admin/layout.jsx), so
// this was never an access bypass, but a non-admin should never see a link
// to a page they can't open.
//
// FIX: packages/config/navigation.js's getVisibleNavGroups({isAdmin}) now
// filters the admin-only item; packages/ui/layout/Shell.jsx fetches the
// real, server-derived admin status ONCE (GET /api/me/is-admin — which
// itself derives identity entirely from Clerk's auth()/currentUser(), never
// a client-supplied field) and passes it down to Sidebar/Topbar/MobileNav.
//
// This spec exercises the REAL, unmodified production components
// (Sidebar.jsx, MobileNav.jsx, Shell.jsx, navigation.js) in a real browser,
// mocking only the network boundary (GET /api/me/is-admin) — exactly the
// same page.route() boundary-mocking pattern already used by
// tests/e2e/voice-route-cleanup.spec.js, so this never depends on a real
// Clerk admin session. The underlying isAdmin value under test comes from
// the mock either way — a real signed-in identity elsewhere in the stack
// doesn't change the CLIENT-side rendering behavior under test here (does
// the nav item appear or not for a given is_admin value).
//
// LIMITATION, stated plainly: /dashboard sits behind Clerk (middleware.js).
// This repo has no Clerk keys configured in this sandbox's .env, which does
// NOT make the route open — verified live (not assumed) that this instead
// activates @clerk/nextjs's KEYLESS MODE (see node_modules/@clerk/nextjs/
// dist/.../server/keyless.d.ts), which tries to auto-provision a temporary
// dev Clerk instance over the network (observed hitting a real
// *.clerk.accounts.dev domain) — this sandbox's egress proxy cannot
// complete that exchange, which was observed producing inconsistent
// 200/404/sign-in-redirect-loop behavior across repeated navigations in the
// SAME run, not a clean, reliable "open" or "closed" state either way. Per
// this repo's existing precedent (tests/e2e/video-presence.spec.js) for a
// Clerk-gated route with no test-mode bypass configured, this spec
// self-skips with a clear reason rather than reporting a flaky pass/fail.
// In a real CI/dev environment with a Clerk testing token / authenticated
// storageState (https://clerk.com/docs/testing/playwright) or real
// publishable/secret keys (which disable keyless mode), this spec should
// run for real — it is checked in now so that coverage exists the moment
// that's true.
import { test, expect } from '@playwright/test'

const HAS_TEST_AUTH = !!process.env.CLERK_TESTING_TOKEN

async function mockIsAdmin(page, isAdmin) {
  await page.route('**/api/me/is-admin', (route) => route.fulfill({ json: { is_admin: isAdmin } }))
}

test.describe('admin nav visibility', () => {
  test.skip(!HAS_TEST_AUTH, 'Requires a Clerk testing token (CLERK_TESTING_TOKEN) or real Clerk keys to reach /dashboard deterministically — this sandbox has neither (empty keys activate Clerk\'s keyless mode, which itself depends on network access to *.clerk.accounts.dev that this sandbox\'s egress proxy cannot complete). See file header.')

  test('a normal (non-admin) account never sees the Admin nav item', async ({ page }) => {
    await mockIsAdmin(page, false)
    await page.goto('/dashboard')

    // Give Shell.jsx's fetch a moment to resolve and re-render.
    await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0)
  })

  test('the authorized admin account sees the Admin nav item, and it links to /admin', async ({ page }) => {
    await mockIsAdmin(page, true)
    await page.goto('/dashboard')

    const adminLink = page.getByRole('link', { name: 'Admin', exact: true })
    await expect(adminLink).toBeVisible({ timeout: 10000 })
    await expect(adminLink).toHaveAttribute('href', '/admin')
    // Settings must still be present alongside it — the admin-only filter
    // must never hide unrelated items in the same nav group.
    await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeVisible()
  })

  test('before the admin check resolves, the nav fails CLOSED (no Admin item, not even briefly)', async ({ page }) => {
    // Delay the response so we can inspect the DOM while isAdmin is still at
    // its initial (false) state — proving the fail-closed default is real,
    // not just true "eventually."
    await page.route('**/api/me/is-admin', async (route) => {
      await new Promise((r) => setTimeout(r, 800))
      route.fulfill({ json: { is_admin: true } })
    })
    await page.goto('/dashboard')
    await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0)
    // ...and it DOES appear once the (mocked-true) check resolves, proving
    // this isn't just permanently hidden by some unrelated bug.
    await expect(page.getByRole('link', { name: 'Admin', exact: true })).toBeVisible({ timeout: 5000 })
  })

  test('a failed admin-status request also fails CLOSED (no Admin item)', async ({ page }) => {
    await page.route('**/api/me/is-admin', (route) => route.fulfill({ status: 500, json: { error: 'boom' } }))
    await page.goto('/dashboard')
    await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0)
  })

  test('the Admin check is asked fresh and is never answered from a cache', async ({ page }) => {
    // Nov 2026: one person's "yes" must never be served to the next person. The page asks with cache: 'no-store', and asks once per
    // signed-in person, not once per component. (A request answered by page.route never reaches the browser's HTTP cache, so the
    // fetch options themselves are what is recorded here.)
    await page.addInitScript(() => {
      window.__isAdminAsks = []
      const original = window.fetch
      window.fetch = function (input, init) {
        const url = typeof input === 'string' ? input : (input && input.url) || ''
        if (url.includes('/api/me/is-admin')) window.__isAdminAsks.push({ cache: (init && init.cache) || (input && input.cache) || 'default' })
        return original.apply(this, arguments)
      }
    })
    await mockIsAdmin(page, false)
    await page.goto('/dashboard')
    await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeVisible({ timeout: 10000 })
    await expect.poll(() => page.evaluate(() => window.__isAdminAsks.length), { timeout: 10000 }).toBeGreaterThan(0)
    const asks = await page.evaluate(() => window.__isAdminAsks)
    expect(asks.length, 'asked once for the one signed-in person').toBe(1)
    expect(asks[0].cache, 'never answered from a cache').toBe('no-store')
  })

  test('the mobile navigation drawer applies the same admin gating as the desktop sidebar', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 }) // below the lg breakpoint — MobileNav's drawer, not Sidebar
    await mockIsAdmin(page, false)
    await page.goto('/dashboard')
    await page.getByRole('button', { name: /open navigation/i }).click()
    await expect(page.getByRole('link', { name: 'Settings', exact: true })).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0)
  })
})
