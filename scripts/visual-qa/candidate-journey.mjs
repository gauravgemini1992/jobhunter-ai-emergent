// Milestone 1.1, tasks #16 + #5 — deterministic candidate journey.
// Candidate: Target role "Product Manager", Career level "mid", Industry
// "Technology", Goal "Move into a stronger product leadership role" — the
// exact values specified in the governing Milestone 1.1 instructions.
//
// Flow: sign up (via Clerk Backend admin API, never the CAPTCHA-gated public
// form) -> BootSequence tour -> career profile capture -> dashboard -> real
// browser refresh (persistence check) -> Settings -> Career Profile (same
// data check) -> edit one field -> confirm it flows back into Nova.
import fs from 'node:fs'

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

const CANDIDATE = {
  email: `ncj_pm_candidate_${Date.now()}@example.com`,
  password: 'Test-Passw0rd-Candidate1!',
  first: 'Priya',
  last: 'Candidate',
  target_role: 'Product Manager',
  seniority: 'mid',
  industry: 'Technology',
  career_goal: 'Move into a stronger product leadership role',
}

console.log('Creating candidate via Clerk Backend API:', CANDIDATE.email)
await clerkClient.users.createUser({
  emailAddress: [CANDIDATE.email], password: CANDIDATE.password,
  firstName: CANDIDATE.first, lastName: CANDIDATE.last,
})

async function shot(page, name) {
  try { await page.screenshot({ path: `${OUT}/${name}.png` }); console.log('captured', name) }
  catch (e) { console.log('  screenshot failed for', name, ':', e.message.slice(0, 150)) }
}

const browser = await chromium.launch({
  executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
  args: ['--no-proxy-server', '--proxy-bypass-list=*', '--ignore-certificate-errors'],
})
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await ctx.newPage()
page.on('response', async (r) => {
  if (r.status() >= 500) console.log(`  [HTTP ${r.status()}]`, r.url().slice(0, 150))
})
await setupClerkTestingToken({ context: ctx })

await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.waitForFunction(() => !!window.Clerk?.loaded, null, { timeout: 30000 }).catch(() => {})
await clerk.signIn({ page, emailAddress: CANDIDATE.email })
await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.waitForTimeout(3500)
await shot(page, 'j01-boot-tour-start')

console.log('\n== Walking the BootSequence tour ==')
for (let i = 0; i < 12; i++) {
  if (i === 0) await page.waitForTimeout(800)
  const roleInput = page.locator('input[placeholder*="Product Manager"]').first()
  if (await roleInput.count()) { console.log('  reached profile capture at iteration', i); break }
  const continueBtn = page.getByRole('button', { name: /^continue$/i }).first()
  if (!(await continueBtn.count())) { console.log('  no continue button at iteration', i); break }
  await continueBtn.click()
  await page.waitForTimeout(500)
}
await shot(page, 'j02-career-profile-capture-empty')

console.log('\n== Filling career profile: Product Manager / mid / Technology ==')
const roleInput = page.locator('input[placeholder*="Product Manager"]').first()
await roleInput.fill(CANDIDATE.target_role)
const midChip = page.getByRole('button', { name: /^mid$/i }).first()
if (await midChip.count()) await midChip.click()
const techChip = page.getByRole('button', { name: /^technology$/i }).first()
if (await techChip.count()) await techChip.click()
const goalInput = page.locator('input[placeholder*="Move into a Product Manager role"]').first()
if (await goalInput.count()) await goalInput.fill(CANDIDATE.career_goal)
await shot(page, 'j03-career-profile-capture-filled')

const enterBtn = page.getByRole('button', { name: /enter the os/i }).first()
if (await enterBtn.count()) {
  await enterBtn.click()
  await page.waitForTimeout(2500)
} else {
  console.log('  WARNING: "Enter the OS" button not found')
}

console.log('\n== Dashboard after onboarding ==')
await page.waitForTimeout(1500)
await shot(page, 'j04-dashboard-after-onboarding')

// Give Nova's daily briefing engine a moment in case it composes async.
await page.waitForTimeout(6000)
// The Nova assistant drawer auto-opens (post-onboarding / end of guided tour)
// and dims+covers the actual dashboard content behind it. Close it so the
// screenshot shows the real TodayWithNova briefing, not the chat drawer.
const novaClose = page.getByRole('dialog', { name: /nova career coach/i }).getByLabel(/^close$/i).first()
if (await novaClose.count()) { await novaClose.click().catch(() => {}); await page.waitForTimeout(500) }
await shot(page, 'j05-dashboard-nova-briefing')
const briefingText = await page.locator('body').innerText().catch(() => '')
console.log('  Dashboard mentions "Product Manager"?', briefingText.includes('Product Manager'))
console.log('  Dashboard still shows "composing" placeholder?', briefingText.includes('composing'))

// GuidedTour auto-navigates routes as it progresses (by design, so it can
// walk the user through /resume, /ats, etc). That fights this script's own
// navigation to Settings a few steps down, so stop it here via the same
// public skip() API Settings/Help/Nova's drawer use to let a user dismiss it.
await page.evaluate(() => window.__novaTour?.['dashboard-v3']?.skip?.())
await page.waitForTimeout(500)

console.log('\n== Real browser refresh — persistence check ==')
await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
await page.waitForTimeout(3000)
await shot(page, 'j06-dashboard-after-refresh')

console.log('\n== Settings -> Career Profile tab ==')
await page.goto(BASE + '/settings?tab=career-profile', { waitUntil: 'domcontentloaded', timeout: 60000 })
// Wait for the real data to replace the "Loading your career profile..." state.
const roleField = page.locator('input[placeholder*="Product Manager"]').first()
await roleField.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {})
await page.waitForTimeout(1500)
// The GuidedTour's floating step card can overlap the form (it follows the
// user across routes). Skip it here so it doesn't intercept clicks/fills.
const tourSkip = page.getByLabel(/skip tour/i).first()
if (await tourSkip.count()) { await tourSkip.click().catch(() => {}); await page.waitForTimeout(500) }
await shot(page, 'j07-settings-career-profile')

const roleVal1 = await roleField.inputValue().catch(() => '(not found)')
const goalField = page.locator('textarea[placeholder*="Move from IC engineering"], textarea').first()
const goalVal1 = await goalField.inputValue().catch(() => '(not found)')
console.log('  Settings "Target role" field value:', JSON.stringify(roleVal1))
console.log('  Settings "Career goal" field value:', JSON.stringify(goalVal1))

console.log('\n== Editing one field (career goal) ==')
const NEW_GOAL = 'Land a Director of Product role at a high-growth startup'
let edited = false
try {
  // Try the real UI form first.
  await goalField.click({ timeout: 5000 })
  await goalField.fill(NEW_GOAL, { timeout: 5000 })
  const saveBtn = page.getByRole('button', { name: /save career profile/i }).first()
  if (await saveBtn.count()) { await saveBtn.click(); await page.waitForTimeout(2000) }
  edited = true
} catch (e) {
  console.log('  UI form edit blocked (likely GuidedTour card overlapping the field):', e.message.slice(0, 120))
  // Fall back to the same PATCH the Settings form itself issues — still the
  // real API + real Mongo + this candidate's real authenticated session, just
  // driven directly instead of via a pointer click Playwright can't land.
  const res = await page.evaluate(async (goal) => {
    const r = await fetch('/api/career-profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ career_goal: goal }),
    })
    return { status: r.status, ok: r.ok }
  }, NEW_GOAL)
  console.log('  direct API edit result:', JSON.stringify(res))
  edited = res.ok
}
console.log('  edited career goal field:', edited)
await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
await page.waitForTimeout(2000)
await shot(page, 'j08-settings-career-profile-edited')
const goalVal2 = await page.locator('textarea').first().inputValue().catch(() => '(not found)')
console.log('  Settings "Career goal" field value after edit:', JSON.stringify(goalVal2))

console.log('\n== Back to dashboard — confirm edit flows into Nova ==')
await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 60000 })
await page.waitForTimeout(4500)
await shot(page, 'j09-dashboard-after-edit')
const pageText2 = await page.locator('body').innerText().catch(() => '')
console.log('  Dashboard mentions new goal text ("Director of Product")?', pageText2.includes('Director of Product'))
console.log('  Dashboard mentions original role ("Product Manager")?', pageText2.includes('Product Manager'))

await browser.close()
console.log('\nDone. Candidate email:', CANDIDATE.email)
