#!/usr/bin/env node
// Nov 2026 — the admin menu (packages/ui/admin/AdminShell.jsx) has a link to every admin section. With Next's default, each link is prefetched as
// soon as it is on screen. The sections are pages the server draws per request behind the admin check, so one visit to /admin/analytics on
// 13 Nov asked for 21 other sections within four seconds; each of them was loaded into the server for good (about 1 MB of memory, which is what
// lifted the server's memory between the 07:00 and 08:00 job pulls) and each ran the admin check again. A throwaway production-mode copy of the
// old code reproduced it (22 requests from one view of one admin page); with prefetch={false} the same view makes none, and a click still opens
// the section. Every <Link> in the admin area now says prefetch={false}.
//
// This keeps that from slipping back, and checks that turning the prefetch off cannot hide a broken link:
//   1) every <Link> in the admin area (app/(dashboard)/admin/** and packages/ui/admin/**) says prefetch={false}; none turns it on, none is
//      imported under another name, and nothing in the admin area calls router.prefetch();
//   2) the menu still lists every admin section (one entry each, none twice) and each entry has a page file behind it.
//
// Zero network calls. Run with: yarn test:admin-nav-no-prefetch

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) } else console.log(`ok — ${label}`)
}
const root = new URL('../../', import.meta.url)
const rootPath = fileURLToPath(root)

// --- the files of the admin area ---
const files = []
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.(jsx|js|tsx|ts)$/.test(name)) files.push(p)
  }
}
walk(join(rootPath, 'app', '(dashboard)', 'admin'))
walk(join(rootPath, 'packages', 'ui', 'admin'))
assert(files.length >= 20, `looked at ${files.length} files of the admin area`)

// Comment-only lines and /* ... */ blocks are left out, so a note that mentions a link in words or as an example is never taken for one.
function withoutComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '')
}

// The opening tag of every <Link ...>: read up to the closing ">" that is outside quotes and outside {braces}, so an arrow function
// (=>) or a ">" inside an attribute can never cut a tag short.
function linkTags(src) {
  const tags = []
  const re = /<Link\b/g
  let m
  while ((m = re.exec(src))) {
    let i = m.index + m[0].length, depth = 0, quote = ''
    for (; i < src.length; i += 1) {
      const c = src[i]
      if (quote) { if (c === '\\') i += 1; else if (c === quote) quote = ''; continue }
      if (c === '"' || c === "'" || c === '`') { quote = c; continue }
      if (c === '{') depth += 1
      else if (c === '}') depth -= 1
      else if (c === '>' && depth === 0) break
    }
    tags.push(src.slice(m.index, i + 1))
  }
  return tags
}

// --- 1) the links ---
let total = 0
const perFile = []
for (const file of files) {
  const rel = relative(rootPath, file)
  const src = withoutComments(readFileSync(file, 'utf8'))
  const tags = linkTags(src)
  const importName = (src.match(/import\s+([A-Za-z_$][\w$]*)\s+from\s+['"]next\/link['"]/) || [])[1]
  if (importName) assert(importName === 'Link', `${rel}: next/link is imported as Link (so every link is seen by this test)`)
  assert(!/router\.prefetch\s*\(/.test(src) && !/\bprefetch\s*\(\s*['"`]\/admin/.test(src), `${rel}: nothing prefetches an admin section by script`)
  if (!tags.length) continue
  total += tags.length
  perFile.push(`${rel}: ${tags.length}`)
  const missing = tags.filter((t) => !/\bprefetch=\{false\}/.test(t))
  assert(missing.length === 0, `${rel}: every <Link> says prefetch={false} (${tags.length} checked${missing.length ? `; without it: ${missing.map((t) => t.replace(/\s+/g, ' ').slice(0, 70)).join(' | ')}` : ''})`)
  const turnedOn = tags.filter((t) => /\bprefetch=\{(?!false\})/.test(t) || /\bprefetch(?=[\s/>])/.test(t))
  assert(turnedOn.length === 0, `${rel}: no <Link> turns the prefetch back on (prefetch={true}, a bare prefetch, prefetch={expression})`)
}
assert(total >= 5, `the admin area draws links in ${perFile.length} files (${perFile.join('; ')})`)

const shell = withoutComments(readFileSync(join(rootPath, 'packages', 'ui', 'admin', 'AdminShell.jsx'), 'utf8'))
assert(linkTags(shell).length === 1 && /ADMIN_NAV\.map/.test(shell) && /\.map\(\s*item\s*=>/.test(shell), 'the menu is still drawn from the ADMIN_NAV list: one <Link>, written once, for every entry')

// --- 2) the entries ---
const hrefs = [...shell.matchAll(/href:\s*'(\/admin[^']*)'/g)].map((m) => m[1])
assert(hrefs.length >= 20, `the menu lists ${hrefs.length} admin sections`)
assert(new Set(hrefs).size === hrefs.length, 'no section is listed twice')
const missingPages = hrefs.filter((h) => !existsSync(new URL(`app/(dashboard)${h}/page.jsx`, root)))
assert(missingPages.length === 0, `every entry has a page behind it (missing: ${missingPages.join(', ') || 'none'})`)
assert(hrefs.includes('/admin') && hrefs.includes('/admin/analytics'), 'the overview and the visitor analytics page are in the menu')

if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1) }
console.log('\nAll admin-nav-no-prefetch assertions passed.')
