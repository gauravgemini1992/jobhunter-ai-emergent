// Minimal, reliable visual capture — signed-out surfaces only (homepage,
// sign-up), desktop + mobile. No Clerk session automation here; kept
// deliberately simple so it doesn't inherit the timing flakiness of the
// full authenticated walkthrough.
import { chromium } from '@playwright/test'
import fs from 'node:fs'

const OUT = '/tmp/screenshots'
fs.mkdirSync(OUT, { recursive: true })
const BASE = 'http://127.0.0.1:3000'

async function shot(page, name) {
  await page.screenshot({ path: `${OUT}/${name}.png` })
  console.log('captured', name)
}

const browser = await chromium.launch({
  executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
  args: ['--no-proxy-server', '--proxy-bypass-list=*', '--ignore-certificate-errors'],
})

for (const [label, viewport] of [['desktop', { width: 1440, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
  const ctx = await browser.newContext({ viewport })
  const page = await ctx.newPage()
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 })
  // The homepage runs a "Composing your experience…" cinematic intro on first
  // visit (cookies cleared each run here) before the real marketing hero
  // appears — give it time to finish rather than screenshotting mid-animation.
  await page.waitForTimeout(14000)
  await shot(page, `homepage-${label}`)

  await page.goto(BASE + '/sign-up', { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(2500)
  await shot(page, `signup-${label}`)
  await ctx.close()
}

await browser.close()
console.log('done')
