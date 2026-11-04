#!/usr/bin/env node
// Nov 2026 — while Clerk runs as a DEVELOPMENT instance it answers every cookie-less request for HTML with a 307 redirect to its
// handshake address, and a crawler never keeps the cookie, so Google could not read a single page (not even /robots.txt).
// lib/crawler-access.js decides which requests skip Clerk's middleware (middleware.js uses it). This test pins the rules:
//   - known crawlers reading PUBLIC pages, and the metadata files for everybody, skip Clerk;
//   - protected pages, sign-in pages and every /api route NEVER skip Clerk, whatever the User-Agent says;
//   - nothing but GET and HEAD ever skips it;
//   - the one list of protected pages matches what middleware.js protected before, and covers every app/(dashboard) folder.
//
// Zero network calls. Run with: node tests/seo/crawler-access.mjs

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PROTECTED_PREFIXES, CLERK_ALWAYS_PREFIXES, NO_CLERK_PATHS,
  isCrawlerUserAgent, needsClerk, shouldBypassClerk, cleanPath, robotsHeaderFor,
} from '../../lib/crawler-access.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) } else console.log(`ok — ${label}`)
}

// --- 1. User-Agent recognition (strings copied from the crawlers' own documentation) ---
const CRAWLERS = {
  'Googlebot smartphone': 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Googlebot desktop': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Google-InspectionTool (URL Inspection)': 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 (compatible; Google-InspectionTool/1.0)',
  'Google-Site-Verification': 'Mozilla/5.0 (compatible; Google-Site-Verification/1.0)',
  'Googlebot-Image': 'Googlebot-Image/1.0',
  'bingbot': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0.1938.76 Safari/537.36',
  'BingPreview': 'Mozilla/5.0 (Windows NT 6.1; WOW64) AppleWebKit/534+ (KHTML, like Gecko) BingPreview/1.0b',
  'DuckDuckBot': 'DuckDuckBot/1.1; (+http://duckduckgo.com/duckduckbot.html)',
  'Applebot': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
  'YandexBot': 'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
  'facebookexternalhit': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  'Twitterbot': 'Twitterbot/1.0',
  'LinkedInBot': 'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
  'Slackbot': 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
  'WhatsApp': 'WhatsApp/2.23.20.0',
  'Discordbot': 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
  'Lighthouse / PageSpeed': 'Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 Chrome-Lighthouse',
  'GPTBot': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.1; +https://openai.com/gptbot',
  'ClaudeBot': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
  'an unnamed bot': 'SomeNewSearchBot/4.2',
}
for (const [name, ua] of Object.entries(CRAWLERS)) assert(isCrawlerUserAgent(ua), `crawler recognised: ${name}`)

const PEOPLE = {
  'Chrome on Mac': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  'Safari on iPhone': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  'Firefox on Windows': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
  'Chrome on Android': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  'Samsung Internet': 'Mozilla/5.0 (Linux; Android 13; SAMSUNG SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/24.0 Chrome/117.0.0.0 Mobile Safari/537.36',
  'Edge on Windows': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
  'Facebook in-app browser': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/450.0.0.0;FBBV/1;FBDV/iPhone15,2]',
  'no User-Agent at all': '',
}
for (const [name, ua] of Object.entries(PEOPLE)) assert(!isCrawlerUserAgent(ua), `person NOT taken for a crawler: ${name}`)
assert(!isCrawlerUserAgent(undefined) && !isCrawlerUserAgent(null), 'a missing User-Agent is not a crawler')

const GOOGLEBOT = CRAWLERS['Googlebot desktop']
const CHROME = PEOPLE['Chrome on Mac']
const bypass = (pathname, userAgent, method = 'GET') => shouldBypassClerk({ method, pathname, userAgent })

// --- 2. What a crawler may read without Clerk ---
for (const p of ['/', '/pricing', '/about', '/blog/some-article', '/salary/data-analyst-in', '/company/google', '/resume-examples/data-analyst',
  '/interview-questions/data-analyst', '/career-roadmap/data-analyst', '/product-roadmap', '/help', '/video-interview', '/tools/ctc-calculator', '/for/freshers']) {
  assert(bypass(p, GOOGLEBOT), `Googlebot reads ${p} without Clerk`)
  assert(!bypass(p, CHROME), `a person on Chrome still goes through Clerk for ${p}`)
}
assert(bypass('/pricing', GOOGLEBOT, 'HEAD'), 'a HEAD request from a crawler skips Clerk too')

// --- 3. Metadata files skip Clerk for everyone ---
for (const p of NO_CLERK_PATHS) {
  assert(bypass(p, CHROME), `${p} skips Clerk for a person`)
  assert(bypass(p, GOOGLEBOT), `${p} skips Clerk for a crawler`)
  assert(bypass(p, ''), `${p} skips Clerk with no User-Agent`)
}
assert(NO_CLERK_PATHS.includes('/robots.txt') && NO_CLERK_PATHS.includes('/sitemap.xml'), '/robots.txt and /sitemap.xml are on the list')

// --- 4. Never skipped: protected pages, auth pages, APIs, anything that is not a plain read ---
for (const p of ['/dashboard', '/dashboard/anything', '/resume', '/resume/upload', '/ats', '/jobs', '/jobs/123', '/applications', '/offers', '/coach', '/companies',
  '/reports', '/analytics', '/settings', '/admin', '/admin/users', '/interview', '/interview/start', '/roadmap', '/timeline', '/achievements',
  '/mock-interview', '/sign-in', '/sign-up', '/sign-up/verify', '/sso-callback', '/api/health', '/api/pricing/plans', '/api/anything/else', '/trpc/x']) {
  assert(!bypass(p, GOOGLEBOT), `Googlebot does NOT skip Clerk for ${p}`)
  assert(needsClerk(p), `${p} needs Clerk`)
}
// Tricks: other spellings of a protected path.
for (const p of ['/Dashboard', '/DASHBOARD/x', '//dashboard', '/dashboard/', '/%64ashboard', '/admin//users', '/API/health', '/%61pi/health']) {
  assert(!bypass(p, GOOGLEBOT), `Googlebot does NOT skip Clerk for the spelling ${p}`)
}
for (const m of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
  assert(!bypass('/pricing', GOOGLEBOT, m), `a ${m} request never skips Clerk`)
  assert(!bypass('/robots.txt', GOOGLEBOT, m), `a ${m} request for /robots.txt never skips Clerk`)
}
// Words that merely start like a protected path are public pages.
for (const p of ['/interview-questions/data-analyst', '/resume-examples/data-analyst', '/product-roadmap', '/company/google', '/jobs-board-tips', '/settings-guide']) {
  assert(!needsClerk(p), `${p} is not a protected path`)
}

// --- 5. cleanPath ---
assert(cleanPath('/Dashboard/?x=1#y') === '/dashboard', 'cleanPath lower-cases, drops the query and the trailing slash')
assert(cleanPath('') === '/' && cleanPath(undefined) === '/', 'cleanPath of nothing is /')
assert(cleanPath('/%E0%A4%A') === '/%e0%a4%a', 'a malformed percent sequence does not throw')

// --- 6. The one list of protected pages ---
// What middleware.js listed before the list moved here (copied from release 21): the generated matcher patterns must be identical.
const OLD_LIST = ['/dashboard', '/dashboard/:path*', '/resume', '/resume/:path*', '/ats', '/ats/:path*', '/jobs', '/jobs/:path*', '/applications',
  '/applications/:path*', '/offers', '/offers/:path*', '/coach', '/coach/:path*', '/companies', '/companies/:path*', '/reports', '/reports/:path*',
  '/analytics', '/analytics/:path*', '/settings', '/settings/:path*', '/admin', '/admin/:path*', '/interview', '/interview/:path*', '/roadmap',
  '/roadmap/:path*', '/timeline', '/timeline/:path*', '/achievements', '/achievements/:path*']
const NEW_LIST = PROTECTED_PREFIXES.flatMap((p) => [p, `${p}/:path*`])
assert(JSON.stringify(NEW_LIST) === JSON.stringify(OLD_LIST), 'the protected-page patterns are exactly the ones release 21 used')

const mw = fs.readFileSync(path.join(ROOT, 'middleware.js'), 'utf8')
assert(/PROTECTED_PREFIXES\.flatMap/.test(mw), 'middleware.js builds its matcher from the shared list')
assert(/shouldBypassClerk\(/.test(mw) && /return clerk\(req, event\)/.test(mw), 'middleware.js applies the crawler rule and otherwise hands over to Clerk')
assert(!/'\/dashboard'/.test(mw), 'middleware.js no longer carries its own copy of the list')

// Every folder of the signed-in app and of the auth pages must need Clerk.
function folders(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
}
for (const f of folders('app/(dashboard)')) assert(needsClerk(`/${f}`), `app/(dashboard)/${f} needs Clerk (so a crawler can never be served it without Clerk)`)
for (const f of folders('app/(auth)')) assert(needsClerk(`/${f}`), `app/(auth)/${f} needs Clerk`)
assert(CLERK_ALWAYS_PREFIXES.includes('/api'), '/api always needs Clerk')

// --- 7. The header a bypassed response carries for a closed group of generated pages ---
assert(robotsHeaderFor('/salary/data-analyst-in', {}) === 'noindex, follow', 'a closed group says noindex in the header')
assert(robotsHeaderFor('/salary', {}) === 'noindex, follow', 'the group landing page says noindex too')
assert(robotsHeaderFor('/salary/data-analyst-in', { NCJ_SEO_INDEX_GROUPS: 'salary' }) === null, 'an opened group carries no header')
assert(robotsHeaderFor('/pricing', {}) === null && robotsHeaderFor('/', {}) === null, 'ordinary pages carry no header')

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll crawler-access assertions passed.')
