// Milestone 1.1, task #19 — visual acceptance pass across the specified
// breakpoints. Desktop: 1440/1280/1024. Mobile: 390/375.
// Single context/page reused across breakpoints (via setViewportSize) so
// localStorage-based onboarding state persists like a real returning visit,
// instead of re-triggering BootSequence at every resize.
import fs from 'node:fs'
const keyless = JSON.parse(fs.readFileSync('/home/claude/ncj-repo/.clerk/.tmp/keyless.json', 'utf8'))
process.env.CLERK_SECRET_KEY = keyless.secretKey
const { chromium } = await import('@playwright/test')
const { clerk, clerkSetup, setupClerkTestingToken } = await import('@clerk/testing/playwright')
const { createClerkClient } = await import('@clerk/backend')
process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = keyless.publishableKey
await clerkSetup({ publishableKey: keyless.publishableKey, secretKey: keyless.secretKey })
const clerkClient = createClerkClient({ secretKey: keyless.secretKey })

const OUT = '/tmp/screenshots/breakpoints'
fs.mkdirSync(OUT, { recursive: true })
const BASE = 'http://127.0.0.1:3000'

const browser = await chromium.launch({
  executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
  args: ['--no-proxy-server', '--proxy-bypass-list=*', '--ignore-certificate-errors'],
})

const email = `ncj_breakpoints_${Date.now()}@example.com`
await clerkClient.users.createUser({ emailAddress: [email], password: 'Test-Passw0rd-BP1!', firstName: 'Sam', lastName: 'Reviewer' })

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
await setupClerkTestingToken({ context: ctx })
await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.waitForFunction(() => !!window.Clerk?.loaded, null, { timeout: 30000 }).catch(() => {})
await clerk.signIn({ page, emailAddress: email })
await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.waitForTimeout(1500)
await page.evaluate(async () => {
  await fetch('/api/career-profile', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target_role: 'Product Manager', seniority: 'mid', industries: ['Technology'], career_goal: 'Move into a stronger product leadership role' }),
  })
  try { localStorage.setItem('ncj_boot_completed_v1', '1') } catch {}
  try { localStorage.setItem('nova_tour_dashboard-v3', 'done') } catch {}
})

async function waitBriefing() {
  for (let i = 0; i < 15; i++) { if (await page.locator('text=/composing/i').count() === 0) break; await page.waitForTimeout(1000) }
  await page.waitForTimeout(800)
}

const DESKTOP = [ [1440, 900], [1280, 800], [1024, 768] ]
for (const [w, h] of DESKTOP) {
  await page.setViewportSize({ width: w, height: h })
  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await waitBriefing()
  await page.screenshot({ path: `${OUT}/dashboard-${w}.png` })
  console.log('captured dashboard-' + w)

  await page.goto(BASE + '/settings?tab=career-profile', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${OUT}/settings-${w}.png` })
  console.log('captured settings-' + w)
}

const MOBILE = [ [390, 844], [375, 667] ]
for (const [w, h] of MOBILE) {
  await page.setViewportSize({ width: w, height: h })
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(6000)
  await page.screenshot({ path: `${OUT}/homepage-${w}.png` })
  console.log('captured homepage-' + w)

  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await waitBriefing()
  await page.screenshot({ path: `${OUT}/dashboard-${w}.png` })
  console.log('captured dashboard-' + w)

  await page.goto(BASE + '/settings?tab=career-profile', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${OUT}/settings-${w}.png` })
  console.log('captured settings-' + w)
}

await browser.close()
console.log('done')
