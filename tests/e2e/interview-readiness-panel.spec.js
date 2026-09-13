// P0-8 — Interview Readiness + Improvement Plan panel — browser regression
// test for the new panel on app/(dashboard)/interview/history/page.jsx.
//
// Every network call is intercepted by page.route() and answered by a small
// stateful fake here — this never depends on a live backend, MongoDB, or a
// real user's data, only on the real client-side React code in
// interview/history/page.jsx (the ReadinessPanel component + its two fetch
// effects).
//
// LIMITATION, stated plainly rather than glossed over — the same one
// tests/e2e/admin-config-pages.spec.js, tests/e2e/offer-intelligence.spec.js
// and tests/e2e/admin-nav-visibility.spec.js already document: /interview/*
// is Clerk-protected (middleware.js's isProtectedRoute), and this sandbox has
// no Clerk test-mode bypass configured and no egress to Clerk's hosted
// handshake endpoint. This is a pre-existing environment constraint, not
// something P0-8 introduced. Per this repo's established convention, this
// spec self-skips with a clear reason when no CLERK_TESTING_TOKEN is
// configured, rather than failing noisily on an auth redirect that has
// nothing to do with the code under test. Wire up a Clerk testing token
// (https://clerk.com/docs/testing/playwright) in an environment whose egress
// allows reaching Clerk to actually execute this.
import { test, expect } from '@playwright/test'

const HAS_TEST_AUTH = !!process.env.CLERK_TESTING_TOKEN

const RESUME = { id: 'e2e-resume-1', file_name: 'resume.pdf', job_title: 'Senior Backend Engineer' }
const ATS = { id: 'e2e-ats-1' }

const READINESS = {
  engine_version: 'v3.1.6',
  target_role: 'Senior Backend Engineer',
  overall: 68,
  readiness_tier: 'strong',
  dimensions: {
    technical:     { value: 74, evidence: {}, reason: 'Composite of ATS keyword+skill match and recent technical-accuracy rubric scores.', suggested_improvement: 'Practice technical scenarios.', estimated_improvement: 10 },
    behavioral:    { value: 60, evidence: {}, reason: 'Driven by STAR-method detection across recent mock answers.', suggested_improvement: 'Rehearse STAR stories.', estimated_improvement: 12 },
    leadership:    { value: 55, evidence: {}, reason: 'Combination of leadership signals in matched skills and rubric leadership score.', suggested_improvement: 'Prepare leadership stories.', estimated_improvement: 15 },
    communication: { value: 70, evidence: {}, reason: 'Rolling average of the communication rubric across recent mock answers.', suggested_improvement: 'Tighten answers.', estimated_improvement: 8 },
    domain:        { value: 80, evidence: {}, reason: 'Coverage of domain-specific skills present in matched skills and JD.', suggested_improvement: 'Deep-dive a flagship project.', estimated_improvement: 6 },
  },
  weights: { technical: 0.28, behavioral: 0.22, leadership: 0.15, communication: 0.18, domain: 0.17 },
  context_summary: { has_ats: true, has_gap: false, recent_answers_used: 0 },
  generated_at: new Date().toISOString(),
}

const PLAN = {
  engine_version: 'v3.1.6',
  target_role: 'Senior Backend Engineer',
  overall_readiness: 68,
  readiness_tier: 'strong',
  items: [
    { area: 'Close skill gap: kubernetes', priority: 'critical', current_score: null, estimated_gain: 8, why: 'Skill "kubernetes" is flagged critical.', action: 'Rehearse two STAR stories.', linked_to: { source: 'career_gap', skill: 'kubernetes' } },
    { area: 'Improve leadership readiness', priority: 'high', current_score: 55, estimated_gain: 15, why: 'Combination of leadership signals...', action: 'Prepare two leadership stories.', linked_to: { source: 'readiness', dimension: 'leadership' } },
    { area: 'Address ATS weakness: limited cloud-native evidence', priority: 'medium', current_score: 68, estimated_gain: 6, why: 'Recruiter-mode ATS engine flagged this.', action: 'Prepare a two-minute answer.', linked_to: { source: 'ats' } },
  ],
  summary: { critical: 1, high: 1, medium: 1, low: 0 },
  linked_engines: { ats: '/api/ats/analyze', career_gap: '/api/career/gap', roadmap: '/api/roadmap/latest', rewrite: '/api/resume/rewrite/section' },
  generated_at: new Date().toISOString(),
}

test.describe('Interview Readiness + Improvement Plan panel (P0-8)', () => {
  test.skip(!HAS_TEST_AUTH, 'Requires a Clerk testing token (CLERK_TESTING_TOKEN) to reach the protected /interview/history route — not configured in this environment. See file header.')

  test('renders the overall score, tier, all 5 dimensions, and priority-sorted improvement items', async ({ page }) => {
    await page.route('**/api/interview/sessions', route => route.fulfill({ json: { items: [] } }))
    await page.route('**/api/resume/list', route => route.fulfill({ json: { items: [RESUME] } }))
    await page.route('**/api/ats/list', route => route.fulfill({ json: { items: [ATS] } }))
    await page.route('**/api/interview/readiness', route => route.fulfill({ json: READINESS }))
    await page.route('**/api/interview/improvement-plan', route => route.fulfill({ json: PLAN }))

    await page.goto('/interview/history')
    await expect(page.getByText('Interview Readiness & Improvement Plan')).toBeVisible({ timeout: 10000 })
    await expect(page.getByText('strong')).toBeVisible()
    for (const label of ['Technical', 'Behavioral', 'Leadership', 'Communication', 'Domain']) {
      await expect(page.getByText(label)).toBeVisible()
    }
    await expect(page.getByText('Close skill gap: kubernetes')).toBeVisible()
    await expect(page.getByText('1 critical')).toBeVisible()

    // Priority order in the DOM: critical item appears before the high item.
    const criticalBox = page.getByText('Close skill gap: kubernetes')
    const highBox = page.getByText('Improve leadership readiness')
    expect(await criticalBox.boundingBox().then(b => b.y)).toBeLessThan(await highBox.boundingBox().then(b => b.y))
  })

  test('shows an honest upload-resume prompt when the user has no resume yet — never a fabricated score', async ({ page }) => {
    await page.route('**/api/interview/sessions', route => route.fulfill({ json: { items: [] } }))
    await page.route('**/api/resume/list', route => route.fulfill({ json: { items: [] } }))
    await page.route('**/api/ats/list', route => route.fulfill({ json: { items: [] } }))
    let calledReadiness = false
    await page.route('**/api/interview/readiness', route => { calledReadiness = true; route.fulfill({ json: READINESS }) })

    await page.goto('/interview/history')
    await expect(page.getByText('Upload a resume to see your readiness score')).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('link', { name: /Go to Resume/i })).toHaveAttribute('href', '/resume')
    expect(calledReadiness).toBe(false) // never calls the scoring endpoint with no resumeId to give it
  })

  test('shows a plain error state (never a stale or fabricated score) when the readiness call fails', async ({ page }) => {
    await page.route('**/api/interview/sessions', route => route.fulfill({ json: { items: [] } }))
    await page.route('**/api/resume/list', route => route.fulfill({ json: { items: [RESUME] } }))
    await page.route('**/api/ats/list', route => route.fulfill({ json: { items: [] } }))
    await page.route('**/api/interview/readiness', route => route.fulfill({ status: 500, json: { error: 'boom' } }))
    await page.route('**/api/interview/improvement-plan', route => route.fulfill({ status: 500, json: { error: 'boom' } }))

    await page.goto('/interview/history')
    await expect(page.getByText(/Could not load your readiness score/i)).toBeVisible({ timeout: 10000 })
  })
})
