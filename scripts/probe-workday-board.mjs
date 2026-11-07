#!/usr/bin/env node
// Release 28 (7 Nov 2026) -- the Workday counterpart of scripts/verify-company-source.mjs: a measuring tape for ONE employer's Workday job board,
// to be used before a Workday board goes into services/jobs/sources/registry.json (verify-company-source.mjs covers Greenhouse, Lever and Ashby
// only; a Workday board is paged, 20 roles a request, so its cost is a number of requests, not one answer).
//
//   node scripts/probe-workday-board.mjs hp.wd5/externalcareersite:HP\ Inc. 3m.wd1/Search [--file list.txt] [--small-ok] [--days 30] [--json out.json]
//   a board is  <tenant>.<shard>/<site>[:Company name]   (the three parts of the address of its careers site,
//   https://<tenant>.<shard>.myworkdayjobs.com/<site>); a line of the file may end in "# a comment"
//
// AT MOST TWO REQUESTS A BOARD, the two the hourly pull makes first, through the same public JSON endpoint a visitor's browser calls:
//   1. the first list page of the whole board: its `total`, the 20 newest roles and the filter groups the careers site offers (`facets`);
//   2. when the region rule's own planner (workday-region-scope.js, Release 25) would ask Workday for our countries only, that filtered first
//      page: the roles of India, Australia, the UK and the UAE, newest first, and their total.
// Requests are spaced 1.3 s apart (VERIFY_SPACING_MS can make that longer, never shorter than 1 s), nothing is retried, and the run STOPS at the
// first HTTP 403 or 429 (exit code 3). The user agent says what this is: ncj-release-check/1.0.
//
// WHAT IT SAYS. The list of a Workday board carries only a day-coarse label ("Posted Today", "Posted 5 Days Ago", ... "Posted 30+ Days Ago"), so
// the window of a role can only be judged up to 30 days, which is also the window of production (JOB_MAX_AGE_DAYS=30); --days takes 1 to 30.
// `by country` is what the board's own filter group counts for each of our countries (any age; a site that names two countries counts under both; `other` = names the
// region rule cannot place, which may still be ours). `fresh` is the number of roles on that first page (the filtered one when there is one) that are inside the window. The list is newest-first
// ONLY MOSTLY (Adobe's is not), so a page that mixes fresh and old roles is a good sign the board is thin but not a proof; a page that is all
// fresh means "20 or more" and the true count needs paging. `pages` is what the pull would pay in list requests (the filtered total / 20 when the
// filter applies, else the whole board / 20), `detail calls` are one per NEW role on top of that (the pull caps them per company and per run).
//
//   ADD            at least 5 fresh roles with a place in our countries (3 with --small-ok)
//   ADD (costly)   the same, but more than 40 list pages a pull
//   THIN           fewer fresh roles than that
//   NONE           the board lists no role of ours (every country it names is foreign), or the filtered list is empty
//   FAILED         no answer, an HTTP error, an answer that is no job list
//
// Exit code: 0 when at least one board gave a verdict, 1 when every board FAILED, 2 for a mistake in the command, 3 when a host answered 403 or
// 429 and the run stopped there (what was already measured is still printed and written to --json).
import fs from 'node:fs'
import { resolveRegionConfig, classifyLocation, placeCountries } from '../services/jobs/sources/job-region-policy.js'
import { planRegionScope, listFacetGroups } from '../services/jobs/sources/workday-region-scope.js'
import { parsePostedOn } from '../services/jobs/sources/listing-window.js'

const USAGE = 'usage: node scripts/probe-workday-board.mjs tenant.wdN/site[:Company name] ... [--file list.txt] [--small-ok] [--days 30] [--json out.json]\n' +
  '       a line of the file may end in "# a comment"'
const fail = (msg) => { console.error(`${msg}\n${USAGE}`); process.exit(2) }

const MIN_FRESH = 5
const MIN_FRESH_SMALL = 3
const COSTLY_PAGES = 40
const PAGE = 20
const SPACING_MS = Math.max(1000, Number.parseInt(process.env.VERIFY_SPACING_MS || '', 10) || 1300) // between two requests; the environment can only make it slower
const TIMEOUT_MS = 20_000
const MAX_BYTES = 4 * 1024 * 1024
const UA = 'ncj-release-check/1.0'
const SPEC = /^([a-z0-9][a-z0-9-]{0,62})\.(wd\d{1,3})\/([A-Za-z0-9][A-Za-z0-9_.-]{0,100})(?::(.{1,100}))?$/

// ---- the command line ------------------------------------------------------------------------------------------------
const args = process.argv.slice(2)
const given = {}
const specs = []
for (let i = 0; i < args.length; i++) {
  const a = args[i]
  if (a === '--small-ok') given['--small-ok'] = true
  else if (a === '--file' || a === '--days' || a === '--json') {
    if (i + 1 >= args.length || args[i + 1].startsWith('--')) fail(`${a} needs a value`)
    given[a] = args[++i]
  } else if (a.startsWith('--')) fail(`unknown option ${a}`)
  else specs.push(a)
}
if (given['--file']) {
  let text
  try { text = fs.readFileSync(given['--file'], 'utf8') } catch (e) { fail(`cannot read ${given['--file']}: ${e.message}`) }
  for (const line of text.split(/\r?\n/)) {
    const s = line.replace(/\s+#.*$/, '').replace(/^\s*#.*$/, '').trim()
    if (s) specs.push(s)
  }
}
if (!specs.length) fail('no board given')
let days = 30
if (given['--days'] !== undefined) {
  days = Number(given['--days'])
  if (!Number.isInteger(days) || days < 1 || days > 30) fail('--days takes a whole number from 1 to 30 (the list of a Workday board labels a role "30+ days" and cannot say more)')
}
const wanted = []
for (const s of specs) {
  const m = SPEC.exec(s)
  if (!m) fail(`not a Workday board: "${s}" (expected tenant.wdN/site[:Company name], for example 3m.wd1/Search)`)
  wanted.push({ tenant: m[1], shard: m[2], site: m[3], name: (m[4] || '').trim() || `${m[1]}/${m[3]}` })
}
if (new Set(wanted.map(w => `${w.tenant}.${w.shard}/${w.site}`.toLowerCase())).size !== wanted.length) fail('a board is given twice')
const min = given['--small-ok'] ? MIN_FRESH_SMALL : MIN_FRESH
const cfg = resolveRegionConfig({}) // India, Australia, the UK, the UAE, as production

// ---- the requests ----------------------------------------------------------------------------------------------------
let requests = 0
let lastAt = 0
let stopped = null
async function ask(url, body) {
  const wait = lastAt + SPACING_MS - Date.now()
  if (wait > 0) await new Promise(res => setTimeout(res, wait))
  lastAt = Date.now()
  requests++
  let res
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': UA },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (e) {
    return { ok: false, why: `no answer (${e?.name === 'TimeoutError' ? 'timed out' : e?.message || 'network error'})` }
  }
  if (res.status === 403 || res.status === 429) {
    stopped = res.status
    return { ok: false, why: `HTTP ${res.status}` }
  }
  if (!res.ok) return { ok: false, why: `HTTP ${res.status}` }
  let text
  try { text = await res.text() } catch (e) { return { ok: false, why: `the answer broke off (${e?.message || 'error'})` } }
  if (text.length > MAX_BYTES) return { ok: false, why: `the answer is larger than ${MAX_BYTES} bytes` }
  try { return { ok: true, json: JSON.parse(text), bytes: text.length } } catch { return { ok: false, why: 'the answer is no JSON' } }
}

// ---- one board -------------------------------------------------------------------------------------------------------
const freshOn = (items) => items.filter(it => { const p = parsePostedOn(it?.postedOn); return !!p && !p.older && p.days <= days }).length
const ours = (items) => items.filter(it => classifyLocation(String(it?.locationsText ?? ''), cfg).verdict !== 'out').length // "2 Locations" and unreadable names are not judged here: the pull reads their detail

// How many roles of the whole board (any age) each of our countries has, read from the filter group the planner would use (a country group first, else the
// site group) through the region rule and placeCountries(): { IN: 60, GB: 30, other: 4 }. `other` = values the rule cannot place (a role there may still be ours).
// An upper bound: a site that names two countries counts under both. null when the board offers no readable group.
const COUNTRY_GROUP = /countr/i
const SITE_GROUP = /^(locations?|primarylocation)$/i
function countryCounts(facets) {
  const groups = listFacetGroups(facets).filter(g => g.values.length > 0)
  const byDepth = (a, b) => a.depth - b.depth || a.order - b.order
  const g = groups.filter(x => COUNTRY_GROUP.test(x.param) || COUNTRY_GROUP.test(x.descriptor)).sort(byDepth)[0] || groups.filter(x => SITE_GROUP.test(x.param)).sort(byDepth)[0]
  if (!g) return null
  const by = {}
  for (const v of g.values) {
    if (v.count === null) continue
    const verdict = classifyLocation(v.descriptor, cfg).verdict
    if (verdict === 'out') continue
    const codes = verdict === 'in' ? placeCountries(v.descriptor).split(',').filter(Boolean) : []
    if (!codes.length) by.other = (by.other || 0) + v.count
    for (const c of codes) by[c] = (by[c] || 0) + v.count
  }
  return by
}

async function probe(w) {
  const base = `https://${w.tenant}.${w.shard}.myworkdayjobs.com/wday/cxs/${w.tenant}/${w.site}/jobs`
  const r = { name: w.name, board: `${w.tenant}.${w.shard}/${w.site}`, requests: 0 }
  const first = await ask(base, { appliedFacets: {}, limit: PAGE, offset: 0, searchText: '' })
  r.requests = 1
  if (!first.ok) return { ...r, verdict: 'FAILED', why: first.why }
  const total = Number(first.json?.total)
  const items = Array.isArray(first.json?.jobPostings) ? first.json.jobPostings : null
  if (!Number.isFinite(total) || total < 0 || !items) return { ...r, verdict: 'FAILED', why: 'the answer is not a Workday job list' }
  r.total = total
  if (total === 0) return { ...r, verdict: 'NONE', why: 'the board lists no role' }
  try { r.by_country = countryCounts(first.json.facets) } catch { r.by_country = null }
  let plan
  try { plan = planRegionScope(first.json.facets, { regionConfig: cfg, unscopedTotal: total }) } catch { plan = { scope: false, reason: 'planner_error' } }
  r.pages_whole = Math.ceil(total / PAGE)
  if (plan.scope && plan.empty) return { ...r, verdict: 'NONE', mode: 'empty', why: `every country the board lists is foreign (${plan.covered} of ${total} roles counted)` }
  let page = items
  let scopedTotal = null
  if (plan.scope) {
    const second = await ask(base, { appliedFacets: plan.appliedFacets, limit: PAGE, offset: 0, searchText: '' })
    r.requests = 2
    if (!second.ok) return { ...r, verdict: 'FAILED', why: `the filtered list failed: ${second.why}` }
    const st = Number(second.json?.total)
    const sitems = Array.isArray(second.json?.jobPostings) ? second.json.jobPostings : null
    if (!Number.isFinite(st) || !sitems) return { ...r, verdict: 'FAILED', why: 'the filtered answer is not a Workday job list' }
    if (st === 0) return { ...r, verdict: 'NONE', mode: plan.mode, why: 'the filtered list (our countries) is empty' }
    scopedTotal = st
    page = sitems
    r.mode = plan.mode
    r.ticked = plan.ids.length
    r.facet_counts = plan.listed
  } else {
    r.mode = `unscoped (${plan.reason})`
  }
  const fresh = freshOn(scopedTotal === null ? page.filter(it => classifyLocation(String(it?.locationsText ?? ''), cfg).verdict !== 'out') : page)
  r.page_items = page.length
  r.fresh = fresh
  r.scoped_total = scopedTotal
  r.pages = Math.ceil((scopedTotal ?? total) / PAGE)
  r.page_ours = scopedTotal === null ? ours(page) : page.length
  const full = fresh === page.length && page.length >= PAGE // all fresh on a full page: "20 or more", the count needs paging
  r.fresh_label = full ? `${fresh}+` : String(fresh)
  if (fresh >= min) {
    return { ...r, verdict: r.pages > COSTLY_PAGES ? 'ADD (costly)' : 'ADD', why: `${r.fresh_label} fresh roles on the first ${scopedTotal === null ? 'unfiltered' : 'filtered'} page, ${r.pages} list pages a pull` }
  }
  return { ...r, verdict: 'THIN', why: `${fresh} fresh role${fresh === 1 ? '' : 's'} on the first ${scopedTotal === null ? 'unfiltered' : 'filtered'} page, the minimum is ${min}` }
}

// ---- the run ---------------------------------------------------------------------------------------------------------
const out = []
for (let k = 0; k < wanted.length; k++) {
  let r
  try { r = await probe(wanted[k]) } catch (e) { r = { name: wanted[k].name, board: `${wanted[k].tenant}.${wanted[k].shard}/${wanted[k].site}`, verdict: 'FAILED', why: `unexpected error: ${e?.message || e}`, requests: 0 } }
  out.push(r)
  const bits = []
  if (r.total !== undefined) bits.push(`whole board ${r.total} roles`)
  if (r.scoped_total !== null && r.scoped_total !== undefined) bits.push(`our countries ${r.scoped_total} (${r.ticked} filter values)`)
  else if (r.mode) bits.push(r.mode)
  if (r.by_country && Object.keys(r.by_country).length) bits.push(`by country (any age) ${Object.entries(r.by_country).map(([c, n]) => `${c} ${n}`).join(', ')}`)
  if (r.fresh_label !== undefined) bits.push(`fresh on page ${r.fresh_label}`)
  if (r.pages !== undefined) bits.push(`${r.pages} list pages (${r.pages_whole} for the whole board)`)
  console.log(`${r.verdict.padEnd(12)} ${r.name} [${r.board}]${bits.length ? ` ${bits.join('; ')}` : ''} -- ${r.why}`)
  if (stopped) {
    console.error(`stopping after ${k + 1} of ${wanted.length} boards: a host answered ${stopped === 429 ? '429 (too many requests)' : '403 (forbidden)'}. Wait, then run the rest later.`)
    process.exitCode = 3
    break
  }
}
const count = v => out.filter(r => r.verdict === v).length
console.log(`\n${out.length} board${out.length === 1 ? '' : 's'} probed with ${requests} request${requests === 1 ? '' : 's'} (${days}-day window, at least ${min} fresh roles): ${count('ADD')} ADD, ${count('ADD (costly)')} ADD (costly), ${count('THIN')} THIN, ${count('NONE')} NONE, ${count('FAILED')} FAILED`)
if (given['--json']) {
  try { fs.writeFileSync(given['--json'], JSON.stringify({ at: new Date().toISOString(), days, min_fresh: min, requests, results: out }, null, 1)) }
  catch (e) { console.error(`could not write ${given['--json']}: ${e.message}`) }
}
if (!process.exitCode && out.length && out.every(r => r.verdict === 'FAILED')) process.exitCode = 1
