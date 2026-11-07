#!/usr/bin/env node
// Check an employer's job board BEFORE it goes into services/jobs/sources/registry.json (Release 24; the registry's comment has pointed
// at this script since Release 23, it did not exist until now).
//
//   node scripts/verify-company-source.mjs greenhouse:deliveroo lever:paytmpayments:Paytm ashby:lendable
//   node scripts/verify-company-source.mjs --file candidates.txt [--small-ok] [--days 30] [--json out.json]
//   (npm run verify:company-source -- greenhouse:deliveroo ...)
//
// A candidate is `ats:slug` or `ats:slug:Company name` (the slug is the last part of the board address: jobs.lever.co/<slug>,
// job-boards.greenhouse.io/<slug>, jobs.ashbyhq.com/<slug>); a file holds one per line, `#` starts a comment (a whole line or the end of one).
// Greenhouse, Lever and Ashby only: those answer with the whole board in ONE request. Workday and SmartRecruiters boards are paged and are
// checked in the browser.
//
// ONE request per board (the polite retry of the pull is switched off here whatever the shell says), spaced 700 ms apart (VERIFY_SPACING_MS=1300
// makes it slower, never faster), through the same
// adapters the hourly pull uses, so the numbers are what the pull would see. Each role goes through the same two rules the pull applies before
// it stores a role, in the pull's order:
//   1. the age window: a role older than the window is not stored; a role with no posting date is (the window cannot judge it);
//   2. the region rule (JOB_REGIONS, by default India, Australia, the UK and the UAE): a role is stored when its own place is in a region, or
//      when it names no place at all ("Remote", empty) and JOB_REGIONS_KEEP_UNPLACED is not off.
// The window is 30 days, the setting in production (JOB_MAX_AGE_DAYS=30). The code's own default is 60, so the script does not read it unless
// the variable is set in the shell; `--days N` sets it explicitly (14 to 365, the range the pull itself accepts).
// One difference from the pull: the answer is read inside the request here (that is how its size is measured), so the 30 s timeout covers the
// whole download; in the pull it covers the wait for the first answer only. A board that is slow to download can be FAILED here.
//
// For each board it prints the size of the answer as the process holds it (that is what the memory cost follows), the roles listed, and how
// they split: KEPT (placed in a region, inside the window; roles with no date included), how many of those have no date, UNPLACED roles
// (stored by the pull, but a search by place never finds them, so they do not count toward the minimum), too old, and outside the regions.
// Then the kept roles per MB, the countries they name, and the share of kept roles that read "this role is for one of our clients" (a
// recruiter or marketplace board, not the employer itself: its roles would be shown under the wrong company), then a verdict:
//
//   ADD          at least 5 kept roles (3 with --small-ok, for India-first startups and Australian / UAE employers), answer under 5.5 MB
//   ADD (heavy)  as ADD, but the answer is 5.5 MB or more and gives at least 5 kept roles per MB: add it with  "heavy": true  so it runs one
//                at a time (COMPANY_SOURCE_HEAVY_LANE); a household name below that density is for a person to decide
//   HOUSEHOLD    5.5 MB or more and under 5 kept roles per MB: worth its memory only if it is a name job seekers look for
//   TOO HEAVY    more than 15 MB
//   RECRUITER    20 % or more of the kept roles are listings for unnamed clients
//   THIN         fewer kept roles than the minimum
//   NONE         no kept role at all (a board like that is read every hour for nothing; do not add it, switch it off if it is in the registry)
//   FAILED       the board did not answer, or lists nothing
//
// The exit code is 0 when at least one board gave a verdict, 1 when every board FAILED (usually the network), 2 for a mistake in the command,
// 3 when a host answered 403 or 429 and the run stopped there (the boards already checked are still printed and written to --json).
//
// The size classes come from the sizes measured on 6 Nov 2026 (the median board is 0.75 MB, the biggest 17.6 MB). The company's
// country, industry and startup flag are NOT guessed here: fill them from the company's own pages.
import fs from 'node:fs'
import { MIN_MAX_AGE_DAYS, MAX_MAX_AGE_DAYS } from '../services/jobs/sources/job-age-policy.js' // pure: nothing here reads the environment

const SPACING_MS = Math.max(700, Number.parseInt(process.env.VERIFY_SPACING_MS || '', 10) || 700) // between two boards; the environment can only make it slower
const USAGE = 'usage: node scripts/verify-company-source.mjs ats:slug[:Company name] ... [--file list.txt] [--small-ok] [--days 30] [--json out.json]\n' +
  '       ats is greenhouse, lever or ashby; a line of the file may end in "# a comment"'
const fail = (msg) => { console.error(`${msg}\n${USAGE}`); process.exit(2) }

// ------------------------------------------------------------------------------------------------ arguments
const OPTIONS = new Set(['--json', '--file', '--days'])
const argv = process.argv.slice(2)
const positional = []
const given = {}
let smallOk = false
for (let i = 0; i < argv.length; i++) {
  let a = argv[i]
  if (a === '--help' || a === '-h') { console.log(USAGE); process.exit(0) }
  if (a === '--small-ok') { smallOk = true; continue }
  let inline = null
  if (a.startsWith('--') && a.includes('=')) { inline = a.slice(a.indexOf('=') + 1); a = a.slice(0, a.indexOf('=')) }
  if (OPTIONS.has(a)) {
    const v = inline !== null ? inline : argv[i + 1]
    if (v === undefined || v === '' || (inline === null && v.startsWith('--'))) fail(`${a} needs a value`)
    given[a] = v
    if (inline === null) i++
    continue
  }
  if (a.startsWith('-')) fail(`unknown option ${a}`)
  positional.push(a)
}
let days = null // null = the production setting (below)
if (given['--days'] !== undefined) {
  if (!/^\d+$/.test(given['--days']) || Number(given['--days']) < MIN_MAX_AGE_DAYS || Number(given['--days']) > MAX_MAX_AGE_DAYS) fail(`--days needs a whole number of days from ${MIN_MAX_AGE_DAYS} to ${MAX_MAX_AGE_DAYS}, got "${given['--days']}"`)
  days = Number(given['--days'])
}
const wanted = [...positional]
if (given['--file']) {
  let text
  try { text = fs.readFileSync(given['--file'], 'utf8') } catch (e) { fail(`cannot read ${given['--file']}: ${e.message}`) }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim() // "greenhouse:acme  # checked 6 Nov" -> "greenhouse:acme"
    if (line) wanted.push(line)
  }
}
if (!wanted.length) fail('no board given')

// ------------------------------------------------------------------------------------------------ what the pull would see
process.env.COMPANY_SOURCE_FETCH_TIMEOUT_MS = process.env.COMPANY_SOURCE_FETCH_TIMEOUT_MS || '30000'
process.env.COMPANY_SOURCE_HTTP_RETRIES = '0' // one request per board, whatever happens (and whatever the shell has set, for example a copy of the production settings)
const { greenhouseAdapter } = await import('../services/jobs/sources/adapters/greenhouse.adapter.js')
const { leverAdapter } = await import('../services/jobs/sources/adapters/lever.adapter.js')
const { ashbyAdapter } = await import('../services/jobs/sources/adapters/ashby.adapter.js')
const { resolveRegionConfig, jobRegionVerdict, placeCountries } = await import('../services/jobs/sources/job-region-policy.js')
const { classifyIngestedJob, resolveMaxAgeDays } = await import('../services/jobs/sources/job-age-policy.js')
const { MB, CLIENT_LISTING, verdictFor, plainText } = await import('../services/jobs/sources/board-vetting.js')
const ADAPTERS = { greenhouse: greenhouseAdapter, lever: leverAdapter, ashby: ashbyAdapter }
if (days === null) days = process.env.JOB_MAX_AGE_DAYS ? resolveMaxAgeDays() : 30

// the number of bytes of the answer, decoded, as the process holds them
const realFetch = globalThis.fetch
let lastBytes = 0
globalThis.fetch = async (url, init) => {
  const res = await realFetch(url, init)
  const buf = Buffer.from(await res.arrayBuffer())
  lastBytes = buf.length
  return new Response(buf, { status: res.status, statusText: res.statusText, headers: res.headers })
}

function parseSpec(spec) {
  const [atsRaw, slugRaw = '', ...rest] = spec.split(':')
  const ats = atsRaw.trim().toLowerCase()
  const slug = slugRaw.trim()
  const name = rest.join(':').trim() || slug
  if (!ADAPTERS[ats]) return { error: `"${atsRaw}" is not one of greenhouse, lever, ashby (paged boards are checked in the browser)` }
  if (!slug) return { error: `"${spec}" has no board name (the last part of the board address, for example ${ats}:acme)` }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(slug)) return { error: `"${slug}" is not a board name (letters, digits, dots, dashes and underscores only)` }
  return { ats, slug, name }
}

async function check(spec, cfg, nowMs) {
  const parsed = parseSpec(spec)
  if (parsed.error) return { spec, name: spec, ats: null, slug: null, ok: false, total: 0, verdict: 'FAILED', why: parsed.error, skipped_request: true }
  const { ats, slug, name } = parsed
  lastBytes = 0
  try {
    const jobs = await ADAPTERS[ats].fetchJobs({ sourceIdentifier: slug, companyName: name, careersUrl: null, domain: null, ctx: {} })
    const mb = lastBytes / MB
    const n = { outside: 0, tooOld: 0, unplaced: 0, kept: 0, undatedKept: 0, clientHits: 0 }
    const countries = {}; const hosts = {}; const sample = []; let newest = 0
    for (const j of jobs) {
      const cl = classifyIngestedJob(j, nowMs, days)
      if (cl.tooOld) { n.tooOld++; continue } // not stored by the pull (which checks the age first, so a role that is both too old and elsewhere counts as too old)
      const rv = jobRegionVerdict(j, cfg)
      if (!rv.keep) { n.outside++; continue } // not stored by the pull
      if (rv.verdict === 'unplaced') { n.unplaced++; continue } // stored, but names no place: reported, not counted
      n.kept++
      if (cl.undated) n.undatedKept++
      else { const t = Date.parse(j.posted_at || ''); if (t > newest) newest = t }
      for (const c of placeCountries(j.location).split(',').filter(Boolean)) countries[c] = (countries[c] || 0) + 1
      if (CLIENT_LISTING.test(plainText(j.description).slice(0, 900)) || CLIENT_LISTING.test(String(j.title || '').slice(0, 300))) n.clientHits++
      try { const h = new URL(j.application_url).host; hosts[h] = (hosts[h] || 0) + 1 } catch { /* no apply link */ }
      if (sample.length < 3) sample.push(`${String(j.title).slice(0, 50)} (${String(j.location).slice(0, 30)})`)
    }
    const clientShare = n.kept ? n.clientHits / n.kept : 0
    const r = {
      spec, name, ats, slug, ok: true, total: jobs.length, mb: +mb.toFixed(2), days,
      kept: n.kept, kept_undated: n.undatedKept, unplaced: n.unplaced, too_old: n.tooOld, outside_regions: n.outside,
      kept_per_mb: mb ? +(n.kept / mb).toFixed(1) : 0, client_share: +clientShare.toFixed(2), countries, apply_hosts: hosts,
      newest: newest ? new Date(newest).toISOString().slice(0, 10) : null, sample,
    }
    return { ...r, ...verdictFor({ ok: true, total: jobs.length, kept: n.kept, unplaced: n.unplaced, mb, clientShare }, { small: smallOk, days }) }
  } catch (e) {
    return { spec, name, ats, slug, ok: false, total: 0, verdict: 'FAILED', why: String(e.message || e).slice(0, 100) }
  }
}

{
  const cfg = resolveRegionConfig()
  const nowMs = Date.now()
  const out = []
  for (const [k, spec] of wanted.entries()) {
    const r = await check(spec, cfg, nowMs)
    out.push(r)
    const extra = [r.mb >= 1 ? `${r.kept_per_mb}/MB` : null, r.kept_undated ? `${r.kept_undated} undated` : null].filter(Boolean).join(', ')
    const detail = r.ok
      ? ` ${r.mb} MB, ${r.total} role${r.total === 1 ? '' : 's'}: ${r.kept} kept${extra ? ` (${extra})` : ''}, ${r.unplaced} unplaced, ${r.too_old} too old, ${r.outside_regions} outside the regions; countries ${JSON.stringify(r.countries)}, newest ${r.newest}`
      : ''
    console.log(`${r.verdict.padEnd(11)} ${r.name}${r.ats ? ` [${r.ats}:${r.slug}]` : ''}${detail} -- ${r.why}`)
    if (!r.ok && /HTTP (403|429)\b/.test(String(r.why || ''))) { // a host that says "forbidden" or "slow down" is asked nothing more
      console.error(`stopping after ${k + 1} of ${wanted.length} boards: ${r.ats} answered ${/429/.test(r.why) ? '429 (too many requests)' : '403 (forbidden)'}. Wait, then run the rest later.`)
      process.exitCode = process.exitCode || 3
      break
    }
    if (k < wanted.length - 1 && !r.skipped_request) await new Promise(res => setTimeout(res, SPACING_MS)) // polite: one board at a time, 700 ms apart or more (VERIFY_SPACING_MS)
  }
  if (given['--json']) {
    try { fs.writeFileSync(given['--json'], JSON.stringify({ at: new Date().toISOString(), regions: cfg.enabled ? cfg.regions : 'off', keep_unplaced: cfg.keepUnplaced, days, results: out }, null, 1)) }
    catch (e) { console.error(`cannot write ${given['--json']}: ${e.message}`); process.exitCode = 1 }
  }
  const counts = {}
  for (const r of out) counts[r.verdict] = (counts[r.verdict] || 0) + 1
  console.log(`\n${out.length} boards checked (${days}-day window): ${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')}`)
  if (out.length && out.every(r => r.verdict === 'FAILED')) { console.error('every board FAILED (check the network, or the board names)'); process.exitCode = 1 }
}
