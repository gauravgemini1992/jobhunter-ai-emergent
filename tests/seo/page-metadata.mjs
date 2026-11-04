#!/usr/bin/env node
// Nov 2026 — what the live-site audit found in the page metadata, pinned so it cannot creep back:
//   - the layout adds " · Not Cooked Jobs" to every title, and about 50 pages added it again themselves ("About · Not Cooked Jobs · Not Cooked Jobs");
//   - titles were too long to show in full in a Google result (over about 60 characters);
//   - the layout's default canonical address was "/", so every page without its own named the HOME PAGE as its original;
//   - a page that sets its own `openGraph` replaces the layout's whole object, so most pages shared with no picture, and eleven pages named
//     pictures under /og/ that were never made.
//
// Zero network calls. Run with: node tests/seo/page-metadata.mjs

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const APP = path.join(ROOT, 'app')
let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) } else console.log(`ok — ${label}`)
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) { if (e.name !== 'api' && e.name !== 'node_modules') walk(p, out) } else if (/^page\.jsx?$/.test(e.name)) out.push(p)
  }
  return out
}
// The signed-in and admin pages are not listed by search engines, so only the public pages are checked.
const pages = walk(APP).filter((f) => !/\(dashboard\)/.test(f))
const rel = (p) => path.relative(APP, p)

// --- The layout ---
const layout = fs.readFileSync(path.join(APP, 'layout.js'), 'utf8')
const BRAND = 'Not Cooked Jobs'
assert(/template:\s*'%s · Not Cooked Jobs'/.test(layout), 'the layout adds the brand name once, to every page title')
assert(/alternates:\s*\{\s*canonical:\s*'\.\/'\s*\}/.test(layout), 'the default canonical is "./" (the page itself), not "/" (the home page)')
assert(!/canonical:\s*'\/'/.test(layout), 'no default canonical points every page at the home page')
assert(/openGraph:\s*\{[^}]*images:\s*\[SHARE_IMAGE\]/s.test(layout) && /twitter:\s*\{[^}]*images:\s*\[SHARE_IMAGE\.url\]/s.test(layout), 'the layout names a share picture for Open Graph and for the X/Twitter card')

// --- The share picture itself ---
const picPath = path.join(ROOT, 'public/og-default.png')
assert(fs.existsSync(picPath), 'public/og-default.png exists')
if (fs.existsSync(picPath)) {
  const buf = fs.readFileSync(picPath)
  const isPng = buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  assert(isPng, 'the share picture is a real PNG file')
  assert(isPng && buf.readUInt32BE(16) === 1200 && buf.readUInt32BE(20) === 630, 'the share picture is 1200 x 630 pixels')
  assert(buf.length < 300 * 1024, `the share picture is under 300 KB (${Math.round(buf.length / 1024)} KB): WhatsApp drops larger ones`)
}

// --- Each page's own title ---
// The page's own title is the first `title:` after its metadata export that is not inside an openGraph / twitter object.
function pageTitle(src) {
  const start = src.search(/export\s+(const\s+metadata|async\s+function\s+generateMetadata|function\s+generateMetadata)/)
  if (start < 0) return null
  const chunk = src.slice(start, start + 2500)
  const re = /(?:^|[\s{,])title:\s*(\{\s*absolute:\s*)?(['"`])((?:\\.|(?!\2)[^\\])*)\2/g
  for (let m; (m = re.exec(chunk));) {
    const lineStart = chunk.lastIndexOf('\n', m.index) + 1
    const before = chunk.slice(lineStart, m.index + 1)
    if (/openGraph|twitter/.test(before)) continue
    if (/^not found$/i.test(m[3])) continue // the title of the 404 answer, not of the page
    return { text: m[3], absolute: !!m[1], dynamic: m[3].includes('${') }
  }
  return null
}
const titles = []
for (const f of pages) {
  const src = fs.readFileSync(f, 'utf8')
  const t = pageTitle(src)
  if (!t) continue
  titles.push({ file: rel(f), ...t })
}
assert(titles.length > 40, `found the own title of ${titles.length} pages`)
const withBrand = titles.filter((t) => !t.absolute && t.text.includes(BRAND))
assert(withBrand.length === 0, `no page title adds the brand name itself, because the layout does (${withBrand.map((t) => t.file).join(', ') || 'none'})`)
const absBrandTwice = titles.filter((t) => t.absolute && t.text.split(BRAND).length > 2)
assert(absBrandTwice.length === 0, 'a title that leads with the brand (absolute) names it only once')
const tooLong = titles.filter((t) => !t.dynamic && (t.absolute ? t.text.length > 60 : t.text.length + (' · ' + BRAND).length > 60))
assert(tooLong.length === 0, `no fixed title is longer than 60 characters once the brand is added (${tooLong.map((t) => `${t.file} ${t.text.length}`).join(', ') || 'none'})`)
const seen = new Map()
for (const t of titles.filter((x) => !x.dynamic)) seen.set(t.text, [...(seen.get(t.text) || []), t.file])
const repeated = [...seen].filter(([, v]) => v.length > 1)
assert(repeated.length === 0, `no two pages share a fixed title (${repeated.map(([k, v]) => `"${k}": ${v.join(' + ')}`).join('; ') || 'none'})`)

// --- Each page's own description ---
// A page with a title and no description shows the HOME page's description in search results (ten pages did: /about, /faq, /careers, /media-kit,
// /updates and the five /trust pages). Policy pages take theirs from policyMetadata; the sign-in pages and /releases (a redirect) need none.
function pageDescription(src) {
  const start = src.search(/export\s+(const\s+metadata|async\s+function\s+generateMetadata|function\s+generateMetadata)/)
  if (start < 0) return null
  const chunk = src.slice(start, start + 2500)
  const re = /(?:^|[\s{,])description:\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g
  for (let m; (m = re.exec(chunk));) {
    const lineStart = chunk.lastIndexOf('\n', m.index) + 1
    if (/openGraph|twitter/.test(chunk.slice(lineStart, m.index + 1))) continue
    return { text: m[2].replace(/\\'/g, "'"), dynamic: m[2].includes('${') }
  }
  return null
}
const layoutDescription = /description:\s*'([^']{40,})'/.exec(layout)?.[1]
const describedPages = pages.filter((f) => !/\(auth\)/.test(f) && /export\s+(const\s+metadata|async\s+function\s+generateMetadata|function\s+generateMetadata)/.test(fs.readFileSync(f, 'utf8')) && !/redirect\(/.test(fs.readFileSync(f, 'utf8')))
const withoutDescription = describedPages.filter((f) => {
  const src = fs.readFileSync(f, 'utf8')
  const i = src.search(/export\s+(const\s+metadata|async\s+function\s+generateMetadata|function\s+generateMetadata)/)
  return !/\bdescription\s*:/.test(src.slice(i, i + 2500)) && !/policyMetadata\(/.test(src.slice(i, i + 2500))
})
assert(describedPages.length > 40, `checked the description of ${describedPages.length} pages`)
assert(withoutDescription.length === 0, `every page with a metadata export has a description of its own (${withoutDescription.map(rel).join(', ') || 'none'})`)
const descSeen = new Map(layoutDescription ? [[layoutDescription, ['app/layout.js (the home page)']]] : [])
for (const f of describedPages) {
  const d = pageDescription(fs.readFileSync(f, 'utf8'))
  if (d && !d.dynamic) descSeen.set(d.text, [...(descSeen.get(d.text) || []), rel(f)])
}
const sameDescription = [...descSeen].filter(([, v]) => v.length > 1)
assert(sameDescription.length === 0, `no two pages (and not the home page) share a fixed description (${sameDescription.map(([k, v]) => `"${k.slice(0, 40)}...": ${v.join(' + ')}`).join('; ') || 'none'})`)
const tooLongDescription = describedPages.map((f) => [rel(f), pageDescription(fs.readFileSync(f, 'utf8'))]).filter(([, d]) => d && !d.dynamic && d.text.length > 200)
assert(tooLongDescription.length === 0, `no fixed description is longer than 200 characters (${tooLongDescription.map(([f, d]) => `${f} ${d.text.length}`).join(', ') || 'none'})`)

// --- The share-card helper ---
const { withShareCards } = await import('../../packages/seo/share-cards.js')
{
  const m = withShareCards({ title: 'About', description: 'Why we exist.' })
  assert(m.title === 'About' && m.description === 'Why we exist.', 'withShareCards keeps the page title and description')
  assert(m.openGraph.title === 'About · Not Cooked Jobs' && m.openGraph.description === 'Why we exist.' && m.openGraph.images[0] === '/og-default.png', 'withShareCards: the Open Graph card has the page title with the brand, its description and the default picture')
  assert(m.twitter.card === 'summary_large_image' && m.twitter.title === 'About · Not Cooked Jobs' && m.twitter.description === 'Why we exist.' && m.twitter.images[0] === '/og-default.png', 'withShareCards: the X card carries the same')
  const own = withShareCards({ title: 'T', description: 'D', openGraph: { type: 'article' } })
  assert(own.openGraph.type === 'article' && own.openGraph.title === 'T · Not Cooked Jobs', 'withShareCards: what a page sets itself wins, the rest is filled in')
  assert(withShareCards({ title: { absolute: 'Not Cooked Jobs home' }, description: 'D' }).twitter.title === 'Not Cooked Jobs home', 'withShareCards: an absolute title is not given the brand twice')
}

// --- Share pictures ---
let ogReferences = 0
for (const f of pages) {
  const src = fs.readFileSync(f, 'utf8')
  for (const m of src.matchAll(/\/og\/([\w-]+\.png)/g)) {
    ogReferences++
    assert(fs.existsSync(path.join(ROOT, 'public/og', m[1])), `${rel(f)} names /og/${m[1]} and that file exists`)
  }
}
assert(ogReferences === 0, 'no page names a picture under /og/ (none was ever made)')
// A page that sets its own openGraph or twitter object must name a picture in it (the layout's object is replaced, not merged).
const withoutPicture = []
for (const f of pages) {
  if (/\(dashboard\)/.test(f)) continue
  const src = fs.readFileSync(f, 'utf8')
  if (!/export\s+(const\s+metadata|async\s+function\s+generateMetadata|function\s+generateMetadata)/.test(src)) continue
  for (const key of ['openGraph', 'twitter']) {
    const i = src.search(new RegExp(`\\b${key}:\\s*\\{`))
    if (i < 0) continue
    // the object ends at the matching closing brace
    let depth = 0, j = src.indexOf('{', i)
    for (; j < src.length; j++) { if (src[j] === '{') depth++; else if (src[j] === '}' && --depth === 0) break }
    if (!/\bimages\s*:/.test(src.slice(i, j + 1))) withoutPicture.push(`${rel(f)} ${key}`)
  }
}
assert(withoutPicture.length === 0, `every page that sets its own openGraph / twitter names a share picture (${withoutPicture.join(', ') || 'none'})`)
// A page that sets its own `openGraph` must also set its own `twitter`: without it the page inherits the LAYOUT's twitter object, and X shows the
// home page's title and description for it (18 pages did, until this release).
const withoutTwitter = []
for (const f of pages) {
  const src = fs.readFileSync(f, 'utf8')
  if (!/export\s+(const\s+metadata|async\s+function\s+generateMetadata|function\s+generateMetadata)/.test(src)) continue
  if (/\bopenGraph:\s*\{/.test(src) && !/\btwitter:\s*\{/.test(src)) withoutTwitter.push(rel(f))
}
assert(withoutTwitter.length === 0, `every page that sets its own openGraph also sets its own twitter card (${withoutTwitter.join(', ') || 'none'})`)

// The share picture keeps its address when it is replaced, so it is not cached "for ever" like the fingerprinted static files.
const nextConfig = fs.readFileSync(path.join(ROOT, 'next.config.js'), 'utf8')
assert(/source:\s*'\/og-default\.png'[\s\S]{0,300}max-age=86400/.test(nextConfig), 'the default share picture is cached for a day, not for a year (it keeps its address when replaced)')

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1) }
console.log('\nall page-metadata checks passed')
