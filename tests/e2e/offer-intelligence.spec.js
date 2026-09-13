// v3.1.8 Offer Intelligence — browser regression test for the three new
// pages built this phase: app/(dashboard)/offers/page.jsx (list + quick-add
// + compare-selection), app/(dashboard)/offers/[id]/page.jsx (detail —
// deterministic compensation/readiness auto-load, AI-gated negotiation with
// honest degradation), and app/(dashboard)/offers/compare/page.jsx
// (multi-offer comparison).
//
// Every network call is intercepted by page.route() and answered by a small
// stateful fake here — this never depends on a live backend, MongoDB, or a
// real offer/application record, only on the real client-side React code in
// the three files above.
//
// LIMITATION, stated plainly rather than glossed over — the same one
// tests/e2e/external-application-workspace.spec.js and
// tests/e2e/application-command-center.spec.js already document: /offers is
// Clerk-protected (middleware.js's isProtectedRoute — see the fix that added
// it there this same phase), and this sandbox has no Clerk test-mode bypass
// configured and no egress to Clerk's hosted handshake endpoint. This is a
// pre-existing environment constraint, not something this phase introduced.
// Per this repo's established convention, this spec self-skips with a clear
// reason when no CLERK_TESTING_TOKEN is configured, rather than failing
// noisily on an auth redirect that has nothing to do with the code under
// test. Wire up a Clerk testing token
// (https://clerk.com/docs/testing/playwright) in an environment whose
// egress allows reaching Clerk to actually execute this.
import { test, expect } from '@playwright/test'

const HAS_TEST_AUTH = !!process.env.CLERK_TESTING_TOKEN

const CFG = {
  version: 'v3.1.8',
  statuses: ['received', 'reviewing', 'negotiating', 'accepted', 'declined', 'withdrawn', 'expired'],
  status_labels: { received: 'Received', reviewing: 'Reviewing', negotiating: 'Negotiating', accepted: 'Accepted', declined: 'Declined', withdrawn: 'Withdrawn', expired: 'Expired' },
  employment_types: ['full_time', 'contract', 'part_time', 'intern', 'consultant'],
  work_models: ['onsite', 'hybrid', 'remote'],
  fx_rates: { INR: 1, USD: 83, EUR: 90, GBP: 105, SGD: 62, AED: 22 },
}

function baseOffer(overrides = {}) {
  return {
    id: 'off-e2e-1', userId: 'user_e2e', company: 'Nimbus Systems', role: 'Staff Engineer',
    level: 'L5', location: 'Bengaluru', country: 'IN', employment_type: 'full_time', work_model: 'hybrid',
    currency: 'INR', status: 'received', applicationId: null,
    offer_date: new Date().toISOString(), joining_date: null, expiry_date: null,
    compensation: {
      base_annual: 4200000, bonus_annual: 400000, variable_pay_annual: 0,
      equity_total_value: 2000000, equity_vesting_years: 4,
      joining_bonus_one_time: 150000, retention_bonus_one_time: 0,
      benefits: { medical_insurance: true, life_insurance: false, disability_insurance: false, relocation_covered: false, retirement_match_pct: 0, wellness_stipend_annual: 0, learning_stipend_annual: 20000 },
      leave: { annual_leave_days: 24, sick_leave_days: 10, parental_leave_weeks: 0, sabbatical_weeks: 0, unlimited_pto: false },
    },
    links: {}, notes: [], createdAt: new Date().toISOString(),
    ...overrides,
  }
}

function compensationResultFor(offer) {
  const c = offer.compensation
  return {
    engine_version: 'v1', currency: offer.currency,
    totals: { first_year_cash: c.base_annual + c.bonus_annual + c.variable_pay_annual + c.joining_bonus_one_time, steady_state_total_comp: c.base_annual + c.bonus_annual + c.variable_pay_annual + Math.round(c.equity_total_value / c.equity_vesting_years) },
    components: {
      base_annual: c.base_annual, bonus_annual: c.bonus_annual, variable_pay_annual: c.variable_pay_annual,
      equity_annualized: Math.round(c.equity_total_value / c.equity_vesting_years), equity_vesting_years: c.equity_vesting_years,
      joining_bonus_one_time: c.joining_bonus_one_time, retention_bonus_one_time: c.retention_bonus_one_time,
    },
    market_positioning: null,
    benefits: { medical_insurance: c.benefits.medical_insurance, life_insurance: c.benefits.life_insurance, disability_insurance: c.benefits.disability_insurance, relocation_covered: c.benefits.relocation_covered, learning_stipend: c.benefits.learning_stipend_annual, wellness_stipend: c.benefits.wellness_stipend_annual },
    leave: { unlimited_pto: c.leave.unlimited_pto, annual_leave_days: c.leave.annual_leave_days, parental_leave_weeks: c.leave.parental_leave_weeks },
  }
}

function readinessResultFor() {
  return {
    overall: 74, tier: 'strong_fit',
    dimensions: {
      offer_fit: { value: 80 }, career_fit: { value: 60 }, financial_fit: { value: 75 },
      growth_potential: { value: 70 }, skill_alignment: { value: 60 }, long_term_value: { value: 78 },
    },
    context: { has_gap: false },
  }
}

async function mockSupportingEndpoints(page) {
  await page.route('**/api/offers/config', route => route.fulfill({ json: CFG }))
  await page.route('**/api/resume/list', route => route.fulfill({ json: { items: [] } }))
  await page.route('**/api/ats/list', route => route.fulfill({ json: { items: [] } }))
}

test.describe('Offer Intelligence', () => {
  test.skip(!HAS_TEST_AUTH, 'Requires a Clerk testing token (CLERK_TESTING_TOKEN) to reach the protected /offers routes — not configured in this environment. See file header.')

  test('empty state renders, and quick-add creates an offer and opens its detail page', async ({ page }) => {
    let offers = []
    let createBody = null
    await mockSupportingEndpoints(page)
    await page.route('**/api/offers', async route => {
      if (route.request().method() === 'POST') {
        createBody = route.request().postDataJSON()
        const created = baseOffer({ id: 'off-new-1', company: createBody.company, role: createBody.role, currency: createBody.currency, compensation: baseOffer().compensation })
        offers = [created]
        await route.fulfill({ json: created })
        return
      }
      await route.fulfill({ json: { items: offers } })
    })
    // Detail-page fetches for the newly created offer.
    await page.route('**/api/offers/off-new-1', route => route.fulfill({ json: offers[0] }))
    await page.route('**/api/offers/off-new-1/compensation', route => route.fulfill({ json: compensationResultFor(offers[0] || baseOffer()) }))
    await page.route('**/api/offers/off-new-1/readiness', route => route.fulfill({ json: readinessResultFor() }))

    await page.goto('/offers')
    await expect(page.getByText('Your first offer will live here.')).toBeVisible({ timeout: 10000 })

    await page.getByPlaceholder('Company').fill('Nimbus Systems')
    await page.getByPlaceholder('Role').fill('Staff Engineer')
    await page.getByRole('button', { name: /add offer/i }).click()

    await expect(page).toHaveURL(/\/offers\/off-new-1$/, { timeout: 10000 })
    expect(createBody, 'the quick-add form posts company/role to POST /api/offers').toMatchObject({ company: 'Nimbus Systems', role: 'Staff Engineer' })
    expect(createBody.applicationId, 'no applicationId query param was present, so none should be sent').toBeUndefined()
  })

  test('the quick-add form pre-fills from an application deep-link and links the new offer back to it', async ({ page }) => {
    let createBody = null
    await mockSupportingEndpoints(page)
    await page.route('**/api/offers', async route => {
      if (route.request().method() === 'POST') {
        createBody = route.request().postDataJSON()
        await route.fulfill({ json: baseOffer({ id: 'off-linked-1', company: createBody.company, role: createBody.role, applicationId: createBody.applicationId }) })
        return
      }
      await route.fulfill({ json: { items: [] } })
    })
    await page.route('**/api/offers/off-linked-1', route => route.fulfill({ json: baseOffer({ id: 'off-linked-1', applicationId: 'app-123' }) }))
    await page.route('**/api/offers/off-linked-1/compensation', route => route.fulfill({ json: compensationResultFor(baseOffer()) }))
    await page.route('**/api/offers/off-linked-1/readiness', route => route.fulfill({ json: readinessResultFor() }))

    await page.goto('/offers?applicationId=app-123&company=Acme%20Corp&role=Engineer')

    await expect(page.getByText('Logging an offer for this application — it will link back automatically.')).toBeVisible({ timeout: 10000 })
    await expect(page.getByPlaceholder('Company')).toHaveValue('Acme Corp')
    await expect(page.getByPlaceholder('Role')).toHaveValue('Engineer')

    await page.getByRole('button', { name: /add offer/i }).click()
    await expect(page).toHaveURL(/\/offers\/off-linked-1$/, { timeout: 10000 })
    expect(createBody.applicationId, 'the deep-linked applicationId must reach the create payload so the offer links back').toBe('app-123')
  })

  test('deleting an offer confirms, calls DELETE, and removes it from the list', async ({ page }) => {
    let offers = [baseOffer({ id: 'off-del-1', company: 'Widgets Inc', role: 'PM' })]
    let deleteCalled = false
    await mockSupportingEndpoints(page)
    await page.route('**/api/offers', route => route.fulfill({ json: { items: offers } }))
    await page.route('**/api/offers/off-del-1', route => {
      if (route.request().method() === 'DELETE') { deleteCalled = true; offers = []; return route.fulfill({ json: { ok: true } }) }
      return route.fulfill({ json: offers[0] || null })
    })
    page.on('dialog', d => d.accept())

    await page.goto('/offers')
    const row = page.getByRole('row', { name: /Widgets Inc/i })
    await expect(row).toBeVisible({ timeout: 10000 })
    await row.getByRole('button', { name: 'Delete offer' }).click()

    await expect(page.getByText('Your first offer will live here.')).toBeVisible({ timeout: 10000 })
    expect(deleteCalled, 'the trash action must call DELETE /api/offers/:id, not just remove it client-side').toBe(true)
  })

  test('compensation and readiness auto-load with zero clicks, and negotiation degrades honestly with no AI provider', async ({ page }) => {
    const offer = baseOffer({ id: 'off-detail-1' })
    let compCalled = false
    let readinessCalled = false
    await mockSupportingEndpoints(page)
    await page.route('**/api/offers', route => route.fulfill({ json: { items: [] } }))
    await page.route('**/api/offers/off-detail-1', route => route.fulfill({ json: offer }))
    await page.route('**/api/offers/off-detail-1/compensation', route => { compCalled = true; return route.fulfill({ json: compensationResultFor(offer) }) })
    await page.route('**/api/offers/off-detail-1/readiness', route => { readinessCalled = true; return route.fulfill({ json: readinessResultFor() }) })
    await page.route('**/api/offers/off-detail-1/negotiation', route => route.fulfill({
      json: {
        llm_used: false,
        opportunities: [{ priority: 'high', template: 'joining_bonus', reason: 'No joining bonus was offered.' }],
        talking_points: [], suggested_counter_offers: [], preparation_tips: [], risk_assessment: [],
        disclaimer: 'Generated from the numbers you entered — always verify before negotiating.',
      },
    }))

    await page.goto('/offers/off-detail-1')

    // The design principle under test: compensation + readiness are
    // deterministic and zero-AI-cost, so they must load on open with no
    // button click at all (unlike negotiation/decision, which are
    // button-gated because they call the LLM).
    await expect.poll(() => compCalled, { timeout: 10000 }).toBe(true)
    await expect.poll(() => readinessCalled).toBe(true)
    await expect(page.getByText('First-year cash')).toBeVisible()
    await expect(page.getByText('strong_fit')).toBeVisible()

    await page.getByRole('button', { name: /get negotiation guidance/i }).click()
    await expect(page.getByText('AI narrative unavailable right now — showing the deterministic opportunities only.')).toBeVisible({ timeout: 10000 })
    await expect(page.getByText(/no joining bonus was offered/i)).toBeVisible()
  })

  test('selecting two offers and comparing shows a real recommendation and per-dimension ranking', async ({ page }) => {
    const offerA = baseOffer({ id: 'off-cmp-a', company: 'Nimbus Systems', role: 'Staff Engineer' })
    const offerB = baseOffer({ id: 'off-cmp-b', company: 'Acme Corp', role: 'Staff Engineer' })
    await mockSupportingEndpoints(page)
    await page.route('**/api/offers', route => route.fulfill({ json: { items: [offerA, offerB] } }))
    await page.route('**/api/offers/compare', async route => {
      const body = route.request().postDataJSON()
      expect(body.offerIds.sort()).toEqual(['off-cmp-a', 'off-cmp-b'].sort())
      await route.fulfill({
        json: {
          weights: { compensation: 0.3, career_growth: 0.15, learning_opportunity: 0.1, work_life_balance: 0.15, role_alignment: 0.1, skill_growth: 0.1, commute_location: 0.05, remote_flexibility: 0.05 },
          offers: [
            { offer_id: 'off-cmp-a', company: 'Nimbus Systems', role: 'Staff Engineer', value: 82, readiness_overall: 74, readiness_tier: 'strong_fit', totals: { first_year_cash: 4750000, steady_state_total_comp: 5100000 }, dimensions: { compensation: { value: 80 }, career_growth: { value: 70 }, learning_opportunity: { value: 60 }, work_life_balance: { value: 75 }, role_alignment: { value: 80 }, skill_growth: { value: 65 }, commute_location: { value: 50 }, remote_flexibility: { value: 40 } } },
            { offer_id: 'off-cmp-b', company: 'Acme Corp', role: 'Staff Engineer', value: 68, readiness_overall: 65, readiness_tier: 'moderate_fit', totals: { first_year_cash: 4200000, steady_state_total_comp: 4400000 }, dimensions: { compensation: { value: 60 }, career_growth: { value: 55 }, learning_opportunity: { value: 50 }, work_life_balance: { value: 60 }, role_alignment: { value: 65 }, skill_growth: { value: 55 }, commute_location: { value: 70 }, remote_flexibility: { value: 80 } } },
          ],
          overall_rank: { 'off-cmp-a': 1, 'off-cmp-b': 2 },
          per_dimension_rank: { compensation: { 'off-cmp-a': 1, 'off-cmp-b': 2 }, remote_flexibility: { 'off-cmp-a': 2, 'off-cmp-b': 1 } },
          recommended_offer_id: 'off-cmp-a',
        },
      })
    })

    await page.goto('/offers')
    await expect(page.getByRole('row', { name: /Nimbus Systems/i })).toBeVisible({ timeout: 10000 })
    await page.getByRole('row', { name: /Nimbus Systems/i }).getByRole('checkbox').check()
    await page.getByRole('row', { name: /Acme Corp/i }).getByRole('checkbox').check()

    await page.getByRole('button', { name: /compare \(2\)/i }).click()
    await expect(page).toHaveURL(/\/offers\/compare\?ids=off-cmp-a,off-cmp-b/, { timeout: 10000 })

    await expect(page.getByText('Top pick')).toBeVisible({ timeout: 10000 })
    // The recommended offer (off-cmp-a / Nimbus Systems) must be the one
    // actually marked "Top pick" — not just any offer in the result.
    const nimbusPanel = page.locator('section', { hasText: 'Nimbus Systems' }).first()
    await expect(nimbusPanel.getByText('Top pick')).toBeVisible()
  })
})
