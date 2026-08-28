// Milestone 1.1, task #17 — verify Nova's personalization genuinely differs
// between two distinct real candidate profiles (not generic/identical text).
import fs from 'node:fs'
const keyless = JSON.parse(fs.readFileSync('/home/claude/ncj-repo/.clerk/.tmp/keyless.json', 'utf8'))
process.env.CLERK_SECRET_KEY = keyless.secretKey
const { chromium } = await import('@playwright/test')
const { clerk, clerkSetup, setupClerkTestingToken } = await import('@clerk/testing/playwright')
const { createClerkClient } = await import('@clerk/backend')
process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = keyless.publishableKey
await clerkSetup({ publishableKey: keyless.publishableKey, secretKey: keyless.secretKey })
const clerkClient = createClerkClient({ secretKey: keyless.secretKey })

const OUT = '/tmp/screenshots'
fs.mkdirSync(OUT, { recursive: true })
const BASE = 'http://127.0.0.1:3000'

const browser = await chromium.launch({
  executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
  args: ['--no-proxy-server', '--proxy-bypass-list=*', '--ignore-certificate-errors'],
})

async function runCandidate(label, profile, firstName) {
  const email = `ncj_${label}_${Date.now()}@example.com`
  await clerkClient.users.createUser({ emailAddress: [email], password: 'Test-Passw0rd-Compare1!', firstName, lastName: 'Candidate' })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  await setupClerkTestingToken({ context: ctx })
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForFunction(() => !!window.Clerk?.loaded, null, { timeout: 30000 }).catch(() => {})
  await clerk.signIn({ page, emailAddress: email })
  await page.goto(BASE + '/dashboard', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(1500)
  await page.evaluate(async (p) => {
    await fetch('/api/career-profile', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p),
    })
    try { localStorage.setItem('ncj_boot_completed_v1', '1') } catch {}
    try { localStorage.setItem('nova_tour_dashboard-v3', 'done') } catch {}
  }, profile)
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
  // Poll until the briefing loader clears (confirmed ~6-7s typical).
  for (let i = 0; i < 20; i++) {
    if (await page.locator('text=/composing/i').count() === 0) break
    await page.waitForTimeout(1000)
  }
  await page.waitForTimeout(1000)
  const cookieClose = page.getByLabel(/dismiss/i).first()
  if (await cookieClose.count()) await cookieClose.click().catch(() => {})
  await page.screenshot({ path: `${OUT}/nova-compare-${label}.png` })
  const text = await page.locator('body').innerText().catch(() => '')
  await ctx.close()
  return { email, text }
}

console.log('== Candidate A: Product Manager / mid / Technology ==')
const a = await runCandidate('candidateA-pm', {
  target_role: 'Product Manager', seniority: 'mid', industries: ['Technology'],
  career_goal: 'Move into a stronger product leadership role',
}, 'Asha')

console.log('== Candidate B: Software Engineer / senior / Technology ==')
const b = await runCandidate('candidateB-swe', {
  target_role: 'Software Engineer', seniority: 'senior', industries: ['Technology'],
  career_goal: 'Move into a staff engineering role with more technical leadership',
}, 'Marcus')

await browser.close()

function extractSnippet(text, label) {
  const idx = text.indexOf('TODAY WITH NOVA')
  return idx >= 0 ? text.slice(idx, idx + 400).replace(/\n+/g, ' | ') : `(TODAY WITH NOVA not found for ${label})`
}
console.log('\n--- Candidate A snippet ---')
console.log(extractSnippet(a.text, 'A'))
console.log('\n--- Candidate B snippet ---')
console.log(extractSnippet(b.text, 'B'))
console.log('\nIdentical text?', extractSnippet(a.text, 'A') === extractSnippet(b.text, 'B'))
