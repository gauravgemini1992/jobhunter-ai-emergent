#!/usr/bin/env node
// Nov 2026 — robots.txt, read the way Google and Bing read it (the longest matching rule wins, "$" ends an address).
// Found while auditing the live site: "Disallow: /resume" and "Disallow: /interview" (signed-in tools) also matched the PUBLIC list pages
// /resume-examples and /interview-questions, because "Allow: /resume-examples/" needs the trailing slash. So Google was told not to open them.
// This test pins: public pages open, signed-in pages closed, the two list pages open again, and every signed-in folder in app/(dashboard) closed.
//
// Zero network calls. Run with: node tests/seo/robots-rules.mjs

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildRobotsTxt, robotsAllows, PUBLIC_GROUP_PATHS } from '../../lib/robots-txt.js'
import { PROTECTED_PREFIXES } from '../../lib/crawler-access.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) } else console.log(`ok — ${label}`)
}

const body = buildRobotsTxt('https://example.test')
assert(/^User-agent: \*$/m.test(body), 'the rules are for every crawler')
assert(body.includes('Sitemap: https://example.test/sitemap.xml'), 'the sitemap address is named')

// --- The reading of the rules itself, on small cases ---
assert(robotsAllows('User-agent: *\nDisallow: /a', '/a/b') === false, 'reader: a prefix rule closes what is under it')
assert(robotsAllows('User-agent: *\nDisallow: /a\nAllow: /a/b', '/a/b') === true, 'reader: the longer Allow beats the shorter Disallow')
assert(robotsAllows('User-agent: *\nDisallow: /a$', '/a') === false && robotsAllows('User-agent: *\nDisallow: /a$', '/a/b') === true, 'reader: "$" ends the address')
assert(robotsAllows('User-agent: *\nDisallow: /a\nAllow: /a', '/a') === true, 'reader: a tie goes to Allow')
assert(robotsAllows('User-agent: *\nDisallow: /x*y', '/xaby') === false, 'reader: "*" matches anything')

// --- What the old file did (copied from the release-21 file) ---
const OLD = ['User-agent: *', 'Allow: /', 'Allow: /resume-examples/', 'Allow: /interview-questions/', 'Allow: /career-roadmap/', 'Allow: /company/', 'Allow: /salary/', 'Disallow: /resume', 'Disallow: /interview', 'Disallow: /roadmap'].join('\n')
assert(robotsAllows(OLD, '/resume-examples') === false, 'the old file closed /resume-examples by accident')
assert(robotsAllows(OLD, '/interview-questions') === false, 'the old file closed /interview-questions by accident')

// --- Public pages are open ---
const OPEN = [
  '/', '/pricing', '/terms', '/privacy', '/refund', '/shipping', '/contact', '/video-interview', '/blog', '/about', '/tools', '/product-roadmap',
  '/resume-examples', '/resume-examples/', '/resume-examples/data-analyst', '/interview-questions', '/interview-questions/data-analyst',
  '/career-roadmap', '/career-roadmap/data-analyst', '/company', '/company/google', '/salary', '/salary/data-analyst-in', '/robots.txt', '/sitemap.xml',
  '/api/og', '/api/og?title=Hello', '/og-default.png',
  // a campaign link to a list page whose name begins like a signed-in tool ("Allow: /resume-examples$" alone would miss the query string)
  '/resume-examples?utm_source=x', '/interview-questions?page=2',
]
for (const p of OPEN) assert(robotsAllows(body, p), `crawlable: ${p}`)
for (const g of PUBLIC_GROUP_PATHS) assert(robotsAllows(body, g) && robotsAllows(body, `${g}/anything`) && robotsAllows(body, `${g}?utm_source=x`), `the ${g} list page (also with a query string) and its pages can be opened (a crawler must open them to read "noindex")`)

// --- Signed-in and internal pages are closed ---
const CLOSED = [
  '/dashboard', '/dashboard/x', '/resume', '/resume/edit', '/ats', '/ats/x', '/jobs', '/jobs/123', '/applications', '/applications/9', '/coach', '/interview', '/interview/x',
  '/roadmap', '/timeline', '/achievements', '/reports', '/analytics', '/settings', '/admin', '/admin/users', '/api/anything', '/offers', '/companies',
  '/mock-interview', '/sign-in', '/sign-up', '/search', '/mic-test', '/design-system',
  // the signed-in tools stay closed with a query string too (the "?" rule above is for the two list pages only)
  '/resume?x=1', '/interview?x=1', '/dashboard?x=1',
]
for (const p of CLOSED) assert(!robotsAllows(body, p), `not crawlable: ${p}`)

// --- Every signed-in page is closed: the middleware list and every folder of app/(dashboard) ---
for (const p of PROTECTED_PREFIXES) assert(!robotsAllows(body, p) && !robotsAllows(body, `${p}/x`), `protected page ${p} is closed in robots.txt`)
const dashboardDir = path.join(ROOT, 'app/(dashboard)')
const folders = fs.readdirSync(dashboardDir, { withFileTypes: true }).filter((d) => d.isDirectory() && !/^[(\[_]/.test(d.name)).map((d) => d.name)
assert(folders.length > 5, `found the ${folders.length} folders of app/(dashboard)`)
for (const f of folders) assert(!robotsAllows(body, `/${f}`) && !robotsAllows(body, `/${f}/x`), `app/(dashboard)/${f} is closed in robots.txt`)

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1) }
console.log('\nall robots.txt checks passed')
