// Milestone 1 visual verification — real browser walkthrough against the
// keyless-Clerk dev instance + local Mongo. Captures screenshots at every
// step of Homepage -> Sign Up -> Onboarding (tour + profile capture) ->
// Dashboard -> Career Profile settings, desktop + mobile.
//
// The public /sign-up form on this dev instance shows a Cloudflare "Verify
// you are human" challenge (confirmed by hand in this same session). Solving
// or routing around that challenge is out of bounds. Instead this script
// provisions the test account through Clerk's own Backend (admin) API and
// establishes the browser session with @clerk/testing's documented
// `clerk.signIn()` helper — a completely different, sanctioned API surface
// Clerk ships specifically for E2E test automation. It never touches, solves,
// or bypasses the CAPTCHA on the public form. See:
// https://clerk.com/docs/testing/overview and https://clerk.com/docs/testing/playwright/overview
import fs from 'node:fs'

// This ephemeral keyless dev instance's own (non-production, auto-generated,
// disposable) secret key. @clerk/testing and @clerk/backend both read
// CLERK_SECRET_KEY from the environment, so it must be set before importing
// either — that's why this happens before the other imports below.
const keyless = JSON.parse(fs.readFileSync('/home/claude/ncj-repo/.clerk/.tmp/keyless.json', 'utf8'))
process.env.CLERK_SECRET_KEY = keyless.secretKey

const { chromium } = await import('@playwright/test')
const { clerk, clerkSetup, setupClerkTestingToken } = await import('@clerk/testing/playwright')
const { createClerkClient } = await import('@clerk/backend')

process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = keyless.publishableKey
await clerkSetup({ publishableKey: keyless.publishableKey, secretKey: keyless.secretKey })

const OUT = '/tmp/screenshots'
fs.mkdirSync(OUT, { recursive: true })
const BASE = 'http://127.0.0.1:3000'

const clerkClient = createClerkClient({ secretKey: keyless.secretKey })

const testEmail = `ncj_milestone1_${Date.now()}@example.com`
const testPassword = 'Test-Passw0rd-Milestone1!'
console.log('Creating test user via Clerk Backend API (admin API, not the public sign-up form):', testEmail)
const testUser = await clerkClient.users.createUser({
  emailAddress: [testEmail],
  password: testPassword,
  firstName: 'Milestone',
  lastName: 'Tester',
})
console.log('Created user id:', testUser.id)

async function shot(page, name) {
  try {
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false, timeout: 15000 })
    console.log('captured', name)
  } catch (e) {
    console.log('  screenshot failed for', name, ':', e.message.slice(0, 150))
  }
}

async function main() {
  const browser = await chromium.launch({
    executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
    // This sandbox's network layer treats the literal hostname "localhost"
    // differently from 127.0.0.1 (documented earlier this session — plain
    // `localhost` navigation resets). Next/Clerk's client occasionally issue
    // internal fetches hardcoded to http://localhost:PORT regardless of the
    // origin actually loaded; force those to resolve to 127.0.0.1 too.
    args: ['--no-proxy-server', '--proxy-bypass-list=*', '--ignore-certificate-errors', '--host-resolver-rules=MAP localhost 127.0.0.1'],
  })

  // ---- Desktop pass ----
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  page.on('console', (m) => { if (m.type() === 'error') console.log('  [console error]', m.text().slice(0, 200)) })
  page.on('response', async (r) => {
    if (r.status() >= 400 && (r.url().includes('clerk') || r.url().includes('accounts.dev'))) {
      let body = ''
      try { body = (await r.text()).slice(0, 500) } catch {}
      console.log(`  [HTTP ${r.status()}]`, r.url().slice(0, 150), '\n    body:', body)
    }
  })

  await setupClerkTestingToken({ context: ctx })

  console.log('\n== Homepage (desktop, signed out) ==')
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForFunction(() => !!window.Clerk?.loaded, null, { timeout: 30000 }).catch(() => {})
  await shot(page, '01-homepage-desktop')

  console.log('\n== Sign-up page (visual only — CAPTCHA-gated, not automated) ==')
  await page.goto(BASE + '/sign-up', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(1500)
  await shot(page, '02-signup-desktop')

  console.log('\n== Establishing session via Clerk Backend API (sanctioned test path) ==')
  // Go back to a plain, non-CAPTCHA page before calling the sign-in helper —
  // the visible bot-detection challenge on /sign-up appears to put the Clerk
  // client in a state where even the unrelated ticket-based sign-in call hangs.
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForFunction(() => !!window.Clerk?.loaded, null, { timeout: 30000 }).catch(() => {})
  let signedIn = false
  try {
    await clerk.signIn({ page, emailAddress: testEmail })
    signedIn = true
  } catch (e) {
    console.log('  clerk.signIn failed:', e.message.slice(0, 400))
  }
  console.log('signedIn =', signedIn)

  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
  await page.waitForTimeout(2000)
  await shot(page, '06-post-signup-landing')

  console.log('\n== Onboarding (BootSequence) ==')
  // Fresh account -> ncj_boot_completed_v1 is unset -> BootSequence auto-opens.
  const bootDialog = page.locator('[role="dialog"]')
  if (await bootDialog.count()) {
    await shot(page, '07-onboarding-tour-step0')
    // Click "Continue" through the cinematic tour to reach the profile step.
    for (let i = 0; i < 9; i++) {
      const continueBtn = page.getByRole('button', { name: /continue/i }).first()
      if (!(await continueBtn.count())) break
      await continueBtn.click()
      await page.waitForTimeout(400)
    }
    await shot(page, '08-onboarding-career-profile-capture')

    // Fill the real capture form
    try {
      const roleInput = page.locator('input[placeholder*="Product Manager"]').first()
      if (await roleInput.count()) {
        await roleInput.fill('Product Manager')
        const midChip = page.getByRole('button', { name: /^mid$/i }).first()
        if (await midChip.count()) await midChip.click()
        const productChip = page.getByRole('button', { name: /^product$/i }).first()
        if (await productChip.count()) await productChip.click()
        await shot(page, '09-onboarding-career-profile-filled')

        const enterBtn = page.getByRole('button', { name: /enter the os/i }).first()
        if (await enterBtn.count()) {
          await enterBtn.click()
          await page.waitForTimeout(1500)
        }
      }
    } catch (e) {
      console.log('  profile-capture fill hit:', e.message.slice(0, 300))
    }
  } else {
    console.log('  BootSequence dialog not found (session may not have been established) — screenshotting dashboard directly')
  }

  await page.waitForTimeout(1500)
  await shot(page, '10-dashboard-after-onboarding')

  console.log('\n== Career Profile settings tab ==')
  await page.goto(BASE + '/settings?tab=career-profile', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
  await page.waitForTimeout(1500)
  await shot(page, '11-settings-career-profile')

  // ---- Mobile pass (reuse the same authenticated context so we see the real product, not the sign-up wall) ----
  console.log('\n== Mobile viewport ==')
  try {
    const mpage = await ctx.newPage()
    await mpage.setViewportSize({ width: 390, height: 844 })
    await mpage.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 })
    await shot(mpage, '12-homepage-mobile')
    await mpage.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
    await mpage.waitForTimeout(1500)
    await shot(mpage, '13-dashboard-mobile')
  } catch (e) {
    console.log('  mobile pass hit:', e.message.slice(0, 300))
  }

  await browser.close()
  console.log('\nDone. Screenshots in', OUT)
}

main().catch((e) => { console.error('FATAL', e); process.exit(1) })
