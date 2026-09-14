// Phase 9 — Video Interview (presence-only) regression test.
//
// Exercises the REAL, unmodified production code (hooks/useNovaVideo.js,
// packages/video/browser-video-provider.js, packages/ui/nova/
// NovaVideoPresence.jsx, app/(dashboard)/interview/page.jsx) in a real
// (headless) browser, using Playwright's own fake-media-device support
// (--use-fake-device-for-media-stream, a real Chromium flag that synthesizes
// a fake camera/mic feed) rather than mocking getUserMedia by hand — this
// gives higher-fidelity coverage of the real MediaDevices contract than a
// hand-rolled fake possibly could.
//
// LIMITATION, stated plainly rather than glossed over: `/interview` is
// Clerk-protected (confirmed in Phase 7's audit of middleware.js). This repo
// has no Clerk test-mode bypass configured. Sept 2026 update: in sandboxes
// with empty Clerk keys (like this one), that does NOT make the route open —
// @clerk/nextjs instead activates its keyless mode, which tries to
// auto-provision a dev Clerk instance over the network
// (*.clerk.accounts.dev) and hangs/behaves inconsistently when the sandbox's
// egress can't complete that handshake (see node_modules/@clerk/nextjs/dist/
// types/server/keyless.d.ts). In a real CI/dev environment this spec should
// run with a Clerk testing token / authenticated storageState per Clerk's
// own Playwright testing docs (https://clerk.com/docs/testing/playwright), or
// with real publishable/secret keys (which disable keyless mode) — until one
// of those is configured, this spec self-skips with a clear reason rather
// than failing noisily, hanging, or silently no-op'ing. It is checked in now
// so the moment auth scaffolding exists, this coverage exists too.
//
// Sept 2026 "FINAL INTERVIEW + ADMIN ACCESS FIX" directive, Section 2: the
// old buried "Turn on camera" text-link toggle and the fixed "Start voice
// interview" button label were replaced by an explicit Interview Mode
// selector (Text/Voice/Video cards) on the same canonical /interview setup
// screen — this file's click targets below were updated to match
// (`Interview mode: Video` card, then a mode-aware `Start video interview`
// button). No behavioral change to the presence-only flow this spec covers.
import { test, expect } from '@playwright/test'

const HAS_TEST_AUTH = !!process.env.CLERK_TESTING_TOKEN

// Sept 2026 production-readiness audit finding #4: `launchOptions` is a
// WORKER-scoped fixture, and Playwright refuses to override a worker-scoped
// fixture inside a test.describe() block ("forces a new worker" — real
// error, reproduced live in this repo's pinned @playwright/test version,
// confirmed via `npx playwright test tests/e2e/video-presence.spec.js
// --list`, not a sandbox artifact). It must be top-level in the file. This
// file has exactly one describe block, so hoisting test.use() here changes
// nothing about which tests it applies to — it's a structural fix only.
test.use({
  permissions: ['camera', 'microphone'],
  launchOptions: {
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream', // auto-accept the permission prompt so the real gUM path runs, not a stub
    ],
  },
})

test.describe('video interview presence layer', () => {
  test.skip(!HAS_TEST_AUTH, 'Requires a Clerk testing token (CLERK_TESTING_TOKEN) to reach the protected /interview route — not configured in this environment. See file header.')

  test('enabling video presence shows a live self-view and never calls MediaRecorder', async ({ page }) => {
    // Fail loudly if any code path ever introduces recording — this is the
    // single most important behavioral guarantee of Phase 9's zero-cost
    // scope, so it's asserted at the browser API level, not just by reading
    // the source.
    await page.addInitScript(() => {
      window.__mediaRecorderCalls = 0
      const OriginalMediaRecorder = window.MediaRecorder
      window.MediaRecorder = new Proxy(OriginalMediaRecorder || function () {}, {
        construct(target, args) { window.__mediaRecorderCalls++; return Reflect.construct(target, args) },
      })
    })

    await page.goto('/interview')
    await page.getByRole('button', { name: /interview mode: video/i }).click()
    // Setup → start a session (mocked network so this never depends on a
    // live resume/AI backend).
    // Part C rebuild (priority J): the live page now renders from
    // session.current_question / question_count_target, not a fixed
    // session.questions array — see interview.service.js's
    // toPublicSessionView(). Mocked to match that real shape.
    await page.route('**/api/interview/start', (route) => route.fulfill({
      json: {
        id: 'sess-e2e-video-1', type: 'behavioral', target_role: 'Software Engineer', difficulty: 'medium',
        questions: [], question_count_target: 1,
        current_question: { id: 'q1', question: 'Tell me about a challenging project.', competency_id: 'ownership', competency_label: 'Ownership', interview_type: 'behavioral', is_follow_up: false },
      },
    }))
    await page.getByRole('button', { name: /start video interview/i }).click()

    await expect(page.getByText(/turn on video presence/i)).toBeVisible({ timeout: 10000 })
    await page.getByRole('button', { name: /enable camera/i }).click()

    // The camera preview <video> element should be present and playing.
    const preview = page.locator('video[aria-label="Your camera preview"]')
    await expect(preview).toBeVisible({ timeout: 10000 })

    // Countdown → live phase.
    await page.getByRole('button', { name: /i'm ready/i }).click()
    await expect(page.getByText(/get comfortable/i)).toBeVisible()
    await expect(page.getByText(/^Q 1 \/ 1/)).toBeVisible({ timeout: 5000 })

    const recorderCalls = await page.evaluate(() => window.__mediaRecorderCalls)
    expect(recorderCalls, 'no code path in the presence-only Phase 9 experience should ever construct a MediaRecorder').toBe(0)
  })

  test('denying camera permission shows the denied state and offers audio-only fallback', async ({ page, context }) => {
    await context.clearPermissions() // simulate a denial by granting nothing
    await page.goto('/interview')
    await page.getByRole('button', { name: /interview mode: video/i }).click()
    await page.route('**/api/interview/start', (route) => route.fulfill({
      json: {
        id: 'sess-e2e-video-2', type: 'behavioral', questions: [], question_count_target: 1,
        current_question: { id: 'q1', question: 'Q1', competency_id: 'ownership', competency_label: 'Ownership', interview_type: 'behavioral', is_follow_up: false },
      },
    }))
    await page.getByRole('button', { name: /start video interview/i }).click()
    await page.getByRole('button', { name: /enable camera/i }).click()

    await expect(page.getByText(/permission was denied|blocked/i)).toBeVisible({ timeout: 10000 })
    await expect(page.getByRole('button', { name: /use audio only instead/i })).toBeVisible()
  })
})
