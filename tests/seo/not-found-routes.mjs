#!/usr/bin/env node
// Nov 2026 — an address that does not exist under /blog, /tools, /academy, /for, /vs or /blueprints used to answer 200 ("found") with a
// noindex tag, which search engines report as a "soft 404" (a page that says "not found" but tells the crawler it is fine). Those six
// pages take their addresses from lists in code, and generateStaticParams lists every one of them, so each page now sets
// dynamicParams = false and any other address gets a real 404.
//
// This keeps that from slipping back, and checks the two things that make it safe:
//   1) every address a page can show is one that generateStaticParams lists (otherwise a real page would turn into a 404), and
//   2) the pages whose addresses come from generated records (company, salary and so on) never get the same setting
//      (otherwise every generated page that was not built in advance would turn into a 404).
//
// Zero network calls. Run with: yarn test:not-found-routes

import { readFileSync } from 'node:fs'
import { ARTICLES, getBySlug, listAll } from '../../content/articles.js'
import { TOOLS, getTool, listTools } from '../../content/tools.js'
import { COURSES, getCourse } from '../../content/courses.js'
import { BLUEPRINTS, getBlueprint } from '../../content/blueprints.js'
import { AUDIENCES, getAudience } from '../../content/audiences.js'
import { COMPARISONS, getComparison } from '../../content/comparisons.js'

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

const MADE_UP = 'this-slug-does-not-exist-ncj-check'
const source = (dir) => readFileSync(new URL(`../../app/${dir}/[slug]/page.jsx`, import.meta.url), 'utf8')

// 1) The six pages that read a fixed list in code.
const FIXED = [
  { dir: 'academy',    list: COURSES,     listed: COURSES,     get: getCourse,     params: /COURSES\.map\(/ },
  { dir: 'blog',       list: ARTICLES,    listed: listAll(),   get: getBySlug,     params: /listAll\(\)\.map\(/ },
  { dir: 'blueprints', list: BLUEPRINTS,  listed: BLUEPRINTS,  get: getBlueprint,  params: /BLUEPRINTS\.map\(/ },
  { dir: 'for',        list: AUDIENCES,   listed: AUDIENCES,   get: getAudience,   params: /AUDIENCES\.map\(/ },
  { dir: 'tools',      list: TOOLS,       listed: listTools(), get: getTool,       params: /listTools\(\)\.map\(/ },
  { dir: 'vs',         list: COMPARISONS, listed: COMPARISONS, get: getComparison, params: /COMPARISONS\.map\(/ },
]
for (const r of FIXED) {
  const src = source(r.dir)
  assert(/^export const dynamicParams = false\s*$/m.test(src), `/${r.dir}/[slug]: dynamicParams is false, so a made-up address is a real 404`)
  assert(r.params.test(src), `/${r.dir}/[slug]: generateStaticParams lists the same list the page looks up`)
  const slugs = r.list.map((x) => x.slug)
  assert(slugs.length > 0, `/${r.dir}/[slug]: the list has ${slugs.length} entries`)
  assert(new Set(slugs).size === slugs.length, `/${r.dir}/[slug]: no address appears twice`)
  assert(r.listed.length === r.list.length, `/${r.dir}/[slug]: the list generateStaticParams reads is the whole list (nothing hidden from it)`)
  assert(slugs.every((s) => r.get(s) && r.get(s).slug === s), `/${r.dir}/[slug]: every address in the list finds its page`)
  assert(!r.get(MADE_UP), `/${r.dir}/[slug]: a made-up address finds nothing`)
}

// 2) The five pages whose addresses come from generated records must stay open to addresses that were not built in advance.
for (const dir of ['career-roadmap', 'company', 'interview-questions', 'resume-examples', 'salary']) {
  assert(!/dynamicParams\s*=\s*false/.test(source(dir)), `/${dir}/[slug]: stays open to generated addresses (no dynamicParams = false)`)
}

if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1) }
console.log('\nAll not-found-route assertions passed.')
