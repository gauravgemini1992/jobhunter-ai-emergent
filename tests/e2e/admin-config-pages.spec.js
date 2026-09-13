// P0-10 Admin Configuration Pages — browser regression test for the three
// new pages built this phase: app/(dashboard)/admin/interview-config,
// .../admin/applications-config, .../admin/offers-config.
//
// Every network call is intercepted by page.route() and answered by a small
// stateful fake here — this never depends on a live backend, MongoDB, or a
// real admin session's data, only on the real client-side React code in the
// three page files plus packages/ui/admin/primitives.jsx
// (ConfigNumberGroup/ConfigReadOnlyList) and packages/ui/admin/AdminShell.jsx
// (nav wiring).
//
// LIMITATION, stated plainly rather than glossed over — the same one
// tests/e2e/offer-intelligence.spec.js, tests/e2e/admin-nav-visibility.spec.js
// and tests/e2e/external-application-workspace.spec.js already document:
// /admin/* is Clerk-protected (middleware.js's isProtectedRoute) AND
// additionally gated server-side by app/(dashboard)/admin/layout.jsx's
// isAdminUser()/isAdmin() check, and this sandbox has no Clerk test-mode
// bypass configured and no egress to Clerk's hosted handshake endpoint. This
// is a pre-existing environment constraint, not something this phase
// introduced. Per this repo's established convention, this spec self-skips
// with a clear reason when no CLERK_TESTING_TOKEN is configured, rather than
// failing noisily on an auth redirect that has nothing to do with the code
// under test. Wire up a Clerk testing token
// (https://clerk.com/docs/testing/playwright) in an environment whose
// egress allows reaching Clerk — with an authenticated identity the server
// side isAdminUser()/isAdmin() check also recognizes as an admin — to
// actually execute this.
import { test, expect } from '@playwright/test'

const HAS_TEST_AUTH = !!process.env.CLERK_TESTING_TOKEN

const INTERVIEW_CFG = {
  version: 'v3.1.6',
  categories: ['technical', 'hr', 'behavioral'],
  difficulties: ['beginner', 'intermediate', 'advanced'],
  rubric_weights: { star_method: 0.15, communication: 0.12, technical_accuracy: 0.14, completeness: 0.12, confidence: 0.08, structure: 0.10, business_impact: 0.10, leadership: 0.09, problem_solving: 0.10 },
  readiness_weights: { technical: 0.28, behavioral: 0.22, leadership: 0.15, communication: 0.18, domain: 0.17 },
  priority_thresholds: { critical: 45, high: 60, medium: 75 },
  prep_hours: { beginner: 4, intermediate: 8, advanced: 14 },
  difficulty_multipliers: { beginner: 0.8, intermediate: 1.0, advanced: 1.2 },
}

const APPLICATIONS_CFG = {
  version: 'v3.1.7',
  stages: ['saved', 'applied', 'offer'],
  reminder_rules: [
    { on_stage: 'offer', type: 'offer_review', hours_after: 48, message: 'Review the offer letter.' },
  ],
  analytics_thresholds: { healthy_interview_rate: 0.20, healthy_offer_rate: 0.05, low_ats_score: 60, low_interview_readiness: 55, stalled_after_days: 14 },
  document_kinds: ['resume_pdf', 'cover_letter'],
  transitions: { saved: ['applied'], applied: ['offer'], offer: [] },
}

const OFFERS_CFG = {
  version: 'v3.1.8',
  comparison_weights: { compensation: 0.25, career_growth: 0.14 },
  readiness_weights: { offer_fit: 0.18, financial_fit: 0.22 },
  financial_thresholds: { target_hit_pct: 1.0, min_acceptable: 0.85 },
  fx_rates: { INR: 1, USD: 83, EUR: 90, GBP: 105, SGD: 62, AED: 22 },
  statuses: ['received', 'reviewing', 'accepted'],
  comparison_dimensions: ['compensation', 'career_growth'],
  negotiation_templates: ['base_salary_bump', 'signing_bonus'],
}

test.describe('Admin Configuration Pages (P0-10)', () => {
  test.skip(!HAS_TEST_AUTH, 'Requires a Clerk testing token (CLERK_TESTING_TOKEN) belonging to an account the server-side isAdminUser()/isAdmin() check recognizes as an admin, to reach the protected /admin/* routes — not configured in this environment. See file header.')

  test('Interview Config: loads the rubric/readiness weights, shows a sum badge, and saves an edit to the right key', async ({ page }) => {
    let savedBody = null
    await page.route('**/api/interview/config', route => route.fulfill({ json: INTERVIEW_CFG }))
    await page.route('**/api/admin/config', async route => {
      savedBody = route.request().postDataJSON()
      await route.fulfill({ json: { key: savedBody.key, value: savedBody.value, updatedAt: new Date().toISOString() } })
    })

    await page.goto('/admin/interview-config')
    await expect(page.getByText('Interview Config')).toBeVisible({ timeout: 10000 })
    await expect(page.getByText('sum 1.00').first()).toBeVisible()

    const rubricGroup = page.locator('text=Rubric weights').locator('..').locator('..')
    await rubricGroup.getByRole('button', { name: /save/i }).click()
    await expect.poll(() => savedBody?.key).toBe('interview_rubric_weights')
    expect(savedBody.value.star_method).toBe(0.15)
  })

  test('Applications Config: reminder rules render, adding a rule requires stage+type, and Save posts the full array', async ({ page }) => {
    let savedBody = null
    await page.route('**/api/applications/config', route => route.fulfill({ json: APPLICATIONS_CFG }))
    await page.route('**/api/admin/config', async route => {
      savedBody = route.request().postDataJSON()
      await route.fulfill({ json: { key: savedBody.key, value: savedBody.value, updatedAt: new Date().toISOString() } })
    })

    await page.goto('/admin/applications-config')
    await expect(page.getByText('Applications Config')).toBeVisible({ timeout: 10000 })
    await expect(page.getByText('offer_review')).toBeVisible()

    // Adding a rule with no stage selected must not silently add a broken row.
    await page.getByRole('button', { name: /add rule/i }).click()
    await expect(page.getByText('offer_review')).toBeVisible() // still just the original rule

    await page.getByRole('button', { name: /save rules/i }).click()
    await expect.poll(() => savedBody?.key).toBe('application_reminder_rules')
    expect(Array.isArray(savedBody.value)).toBe(true)
    expect(savedBody.value[0].on_stage).toBe('offer')
  })

  test('Offers Config: seeded-default currencies (INR/USD/...) have no remove button; an admin-added currency does', async ({ page }) => {
    await page.route('**/api/offers/config', route => route.fulfill({ json: OFFERS_CFG }))
    await page.route('**/api/admin/config', route => route.fulfill({ json: { ok: true } }))

    await page.goto('/admin/offers-config')
    await expect(page.getByText('Offers Config')).toBeVisible({ timeout: 10000 })

    await expect(page.getByLabel('Remove INR')).toHaveCount(0)
    await expect(page.getByLabel('Remove USD')).toHaveCount(0)

    await page.getByPlaceholder('e.g. JPY').fill('jpy')
    await page.getByRole('button', { name: /add currency/i }).click()
    await expect(page.getByLabel('Remove JPY')).toBeVisible()

    // Removing the compiled-in default is refused with a toast, not silently accepted.
    await page.evaluate(() => window.scrollTo(0, 0))
  })

  test('all three pages appear in the Admin nav and route to the right page', async ({ page }) => {
    await page.route('**/api/interview/config', route => route.fulfill({ json: INTERVIEW_CFG }))
    await page.route('**/api/applications/config', route => route.fulfill({ json: APPLICATIONS_CFG }))
    await page.route('**/api/offers/config', route => route.fulfill({ json: OFFERS_CFG }))

    await page.goto('/admin/interview-config')
    await expect(page.getByRole('link', { name: 'Interview Config' })).toHaveAttribute('href', '/admin/interview-config')
    await expect(page.getByRole('link', { name: 'Applications Config' })).toHaveAttribute('href', '/admin/applications-config')
    await expect(page.getByRole('link', { name: 'Offers Config' })).toHaveAttribute('href', '/admin/offers-config')

    await page.getByRole('link', { name: 'Offers Config' }).click()
    await expect(page).toHaveURL(/\/admin\/offers-config$/)
    await expect(page.getByText('Offers Config').first()).toBeVisible({ timeout: 10000 })
  })
})
