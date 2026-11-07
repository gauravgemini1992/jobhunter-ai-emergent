#!/usr/bin/env node
// Release 28 -- scripts/probe-workday-board.mjs, the command that measures an employer's Workday job board before it goes into the registry.
// Fully offline: the script runs as a child process with a preloaded fake `fetch` (no request leaves the machine), and the fake writes every
// request it receives (address, user agent, body) to a log so the test can count them. What is pinned:
//   - at most two requests a board: the whole board's first page, then (only when the planner of Release 25 would filter) the filtered first page;
//   - the user agent says what the request is, nothing is retried, and the run stops at the first 403 or 429 without asking the next board;
//   - the verdicts: ADD, ADD (costly), THIN, NONE, FAILED, the minimum of 5 (3 with --small-ok) and the 30-day window of the day-coarse label;
//   - the options and their error messages, the list file with comments, the --json file.
// The requests are spaced at least 1 s apart (that is the script's politeness, not something a test can switch off), so this suite takes a while.
//
// Run with: node tests/jobs/probe-workday-board.mjs

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const repo = process.cwd()
let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ncj-probe-wd-'))
const requestLog = path.join(tmp, 'requests.log')
const preload = path.join(tmp, 'fake-fetch.mjs')
fs.writeFileSync(preload, `
import fs from 'node:fs'
const LOG = process.env.PROBE_REQUEST_LOG
const label = n => n === 0 ? 'Posted Today' : n === 1 ? 'Posted Yesterday' : n >= 30 ? 'Posted 30+ Days Ago' : 'Posted ' + n + ' Days Ago'
const item = (loc, ageDays, n) => ({ title: 'Role ' + n, externalPath: '/job/x/' + n, locationsText: loc, postedOn: label(ageDays), bulletFields: ['R' + n] })
const items = (n, loc, ageDays) => Array.from({ length: n }, (_, i) => item(loc, ageDays, i))
const countryFacets = (rows) => [{ facetParameter: 'locationCountry', descriptor: 'Country', values: rows.map(([descriptor, id, count]) => ({ descriptor, id, count })) }]
const tenants = {
  // a big American board with India and the UK among its countries: the planner filters; the filtered first page is 20 fresh roles
  good: (filtered) => filtered
    ? { total: 158, jobPostings: [...items(12, 'Bengaluru, India', 2), ...items(5, 'London, United Kingdom', 4), ...items(3, 'Bengaluru, India', 31)] }
    : { total: 1060, jobPostings: items(20, 'Austin, TX', 1), facets: countryFacets([['United States of America', 'us1', 900], ['India', 'in1', 120], ['United Kingdom', 'uk1', 40]]) },
  // the same, but the filtered list is long: 1,000 roles are 50 list pages a pull
  costly: (filtered) => filtered
    ? { total: 1000, jobPostings: items(20, 'Mumbai, India', 1) }
    : { total: 3000, jobPostings: items(20, 'Austin, TX', 1), facets: countryFacets([['United States of America', 'us1', 2000], ['India', 'in1', 1000]]) },
  // every country it names is foreign and the counts account for the whole board
  foreign: () => ({ total: 600, jobPostings: items(20, 'Toronto, Canada', 1), facets: countryFacets([['United States of America', 'us1', 500], ['Canada', 'ca1', 100]]) }),
  // a filtered list that is empty
  hollow: (filtered) => filtered
    ? { total: 0, jobPostings: [] }
    : { total: 1060, jobPostings: items(20, 'Austin, TX', 1), facets: countryFacets([['United States of America', 'us1', 900], ['India', 'in1', 120], ['United Kingdom', 'uk1', 40]]) },
  // a small board with no facets at all: the planner does not filter, the first page is read as it is (4 roles of ours inside the window, 2 older, 6 abroad)
  small: () => ({ total: 12, jobPostings: [...items(4, 'Bengaluru, India', 3), ...items(2, 'London, United Kingdom', 30), ...items(6, 'Austin, TX', 1)] }),
  // a board whose answer is no job list
  odd: () => ({ message: 'hello' }),
  empty: () => ({ total: 0, jobPostings: [] }),
}
globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url)
  const tenant = u.hostname.split('.')[0]
  const body = JSON.parse(opts.body || '{}')
  const filtered = Object.keys(body.appliedFacets || {}).length > 0
  fs.appendFileSync(LOG, JSON.stringify({ url: String(url), method: opts.method, ua: (opts.headers || {})['User-Agent'], body }) + '\\n')
  if (tenant === 'gone') return { ok: false, status: 404, text: async () => '' }
  if (tenant === 'busy') return { ok: false, status: 429, text: async () => '' }
  if (tenant === 'forbidden') return { ok: false, status: 403, text: async () => '' }
  if (tenant === 'filterbusy') return filtered ? { ok: false, status: 429, text: async () => '' } : { ok: true, status: 200, text: async () => JSON.stringify(tenants.good(false)) }
  const make = tenants[tenant]
  if (!make) return { ok: false, status: 500, text: async () => '' }
  return { ok: true, status: 200, text: async () => JSON.stringify(make(filtered)) }
}
`)

function run(args, env = {}) {
  fs.rmSync(requestLog, { force: true })
  const r = spawnSync(process.execPath, ['--no-warnings', '--import', pathToFileURL(preload).href, 'scripts/probe-workday-board.mjs', ...args], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, PROBE_REQUEST_LOG: requestLog, ...env },
  })
  const log = fs.existsSync(requestLog) ? fs.readFileSync(requestLog, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
  return { code: r.status, out: r.stdout, err: r.stderr, log }
}
const line = (out, name) => out.split('\n').find(l => l.includes(name)) || ''

// ------------------------------------------------------------------------------------------------ 1. a board the planner filters: two requests
{
  const r = run(['good.wd5/Careers:Good Co'])
  assert(r.code === 0, 'a measured board exits 0')
  assert(r.log.length === 2, `a filtered board costs exactly two requests (got ${r.log.length})`)
  assert(r.log.every(q => q.method === 'POST' && q.ua === 'ncj-release-check/1.0'), 'both are POSTs that say who is asking (ncj-release-check/1.0)')
  assert(r.log[0].url === 'https://good.wd5.myworkdayjobs.com/wday/cxs/good/Careers/jobs', 'the address is the board\'s own public list endpoint')
  assert(Object.keys(r.log[0].body.appliedFacets).length === 0 && r.log[0].body.limit === 20 && r.log[0].body.offset === 0, 'the first request is the unfiltered first page of 20')
  assert(JSON.stringify(r.log[1].body.appliedFacets) === JSON.stringify({ locationCountry: ['in1', 'uk1'] }), 'the second asks for India and the United Kingdom only (the values the planner ticks)')
  const l = line(r.out, 'Good Co')
  assert(/^ADD\s/.test(l), 'it reads ADD')
  assert(/whole board 1060 roles/.test(l) && /our countries 158 \(2 filter values\)/.test(l), 'it shows the whole board and the filtered total')
  assert(/fresh on page 17/.test(l), 'fresh counts the roles of the page inside 30 days (17 of 20; three are "30+ days")')
  assert(/8 list pages \(53 for the whole board\)/.test(l), 'pages: 158 / 20 = 8 filtered against 53 for the whole board')
  assert(/by country \(any age\) IN 120, GB 40/.test(l), 'the board\'s own country counts are shown for our countries (the 900 for the United States are left out)')
  assert(/1 board probed with 2 requests/.test(r.out), 'the closing line counts the boards and the requests')
}

// ------------------------------------------------------------------------------------------------ 2. costly, foreign, hollow, small, odd
{
  const r = run(['costly.wd5/Careers:Costly Co', 'foreign.wd1/Jobs:Foreign Co', 'hollow.wd1/Jobs:Hollow Co'])
  assert(/^ADD \(costly\)/.test(line(r.out, 'Costly Co')) && /50 list pages/.test(line(r.out, 'Costly Co')), 'more than 40 list pages a pull reads ADD (costly)')
  assert(/^NONE\s/.test(line(r.out, 'Foreign Co')) && /every country the board lists is foreign/.test(line(r.out, 'Foreign Co')), 'a board whose countries are all foreign reads NONE')
  assert(r.log.filter(q => q.url.includes('foreign.wd1')).length === 1, 'NONE costs one request (no filtered page is asked)')
  assert(/^NONE\s/.test(line(r.out, 'Hollow Co')) && /empty/.test(line(r.out, 'Hollow Co')), 'an empty filtered list reads NONE')
  assert(r.log.length === 2 + 1 + 2, `costly 2 + foreign 1 + hollow 2 = 5 requests (got ${r.log.length})`)
}
{
  const r = run(['small.wd3/Careers:Small Co'])
  assert(r.log.length === 1, 'a board the planner does not filter costs one request')
  const l = line(r.out, 'Small Co')
  assert(/^THIN\s/.test(l) && /4 fresh roles/.test(l), 'four fresh roles of ours (the two London roles are 30+ days, the six abroad are not ours) are THIN against the minimum of 5')
  const s = run(['small.wd3/Careers:Small Co', '--small-ok'])
  assert(/^ADD\s/.test(line(s.out, 'Small Co')), '--small-ok lowers the minimum to 3: the same board reads ADD')
}
{
  const r = run(['odd.wd1/Careers:Odd Co', 'empty.wd1/Careers:Empty Co', 'gone.wd1/Nope:Gone Co'])
  assert(/^FAILED\s/.test(line(r.out, 'Odd Co')) && /not a Workday job list/.test(line(r.out, 'Odd Co')), 'an answer that is no job list reads FAILED')
  assert(/^NONE\s/.test(line(r.out, 'Empty Co')) && /lists no role/.test(line(r.out, 'Empty Co')), 'a board with total 0 reads NONE')
  assert(/^FAILED\s/.test(line(r.out, 'Gone Co')) && /HTTP 404/.test(line(r.out, 'Gone Co')), 'HTTP 404 reads FAILED with the status')
  assert(r.log.filter(q => q.url.includes('gone.wd1')).length === 1, 'a failure is not retried')
  assert(r.code === 0, 'at least one board gave a verdict: exit 0')
  const f = run(['gone.wd1/Nope:Gone Co'])
  assert(f.code === 1, 'every board FAILED: exit 1')
}

// ------------------------------------------------------------------------------------------------ 3. a host that says stop
{
  const r = run(['good.wd5/Careers:Good Co', 'busy.wd1/Careers:Busy Co', 'small.wd3/Careers:Small Co'])
  assert(r.code === 3, 'HTTP 429 stops the run with exit code 3')
  assert(/^FAILED\s/.test(line(r.out, 'Busy Co')) && /HTTP 429/.test(line(r.out, 'Busy Co')), 'the board that answered 429 is reported')
  assert(!r.out.includes('Small Co'), 'the board after it is not asked and not reported')
  assert(/stopping after 2 of 3 boards/.test(r.err) && /429/.test(r.err), 'the message says where it stopped and why')
  assert(/ADD/.test(line(r.out, 'Good Co')), 'what was measured before the stop is still printed')
  const j = path.join(tmp, 'stopped.json')
  run(['good.wd5/Careers:Good Co', 'forbidden.wd1/Careers:Forbidden Co', 'small.wd3/Careers:Small Co', '--json', j])
  const data = JSON.parse(fs.readFileSync(j, 'utf8'))
  assert(data.results.length === 2 && data.requests === 3, 'the --json file holds what was measured (2 boards, 3 requests) when a 403 stopped the run')
  const q = run(['filterbusy.wd5/Careers:Filter Busy Co', 'small.wd3/Careers:Small Co'])
  assert(q.code === 3 && /filtered list failed/.test(line(q.out, 'Filter Busy Co')) && q.log.length === 2, 'a 429 on the filtered page also stops the run, before the next board')
}

// ------------------------------------------------------------------------------------------------ 4. the command line
{
  const f = path.join(tmp, 'list.txt')
  fs.writeFileSync(f, '# a comment line\nsmall.wd3/Careers:Small Co   # trailing comment\n\n   \n')
  const r = run(['--file', f, '--small-ok'])
  assert(r.code === 0 && /^ADD\s/.test(line(r.out, 'Small Co')) && r.log.length === 1, 'a list file: comment lines, trailing comments and blank lines are ignored')
  const bad = [
    [[], 'no board given'],
    [['notaboard'], 'not a Workday board'],
    [['good.wd5/Careers', '--days'], '--days needs a value'],
    [['good.wd5/Careers', '--days', '45'], '--days takes a whole number from 1 to 30'],
    [['good.wd5/Careers', '--days', '0'], '--days takes a whole number from 1 to 30'],
    [['good.wd5/Careers', '--nope'], 'unknown option --nope'],
    [['good.wd5/Careers', 'good.wd5/Careers'], 'a board is given twice'],
    [['--file', path.join(tmp, 'missing.txt')], 'cannot read'],
  ]
  for (const [a, msg] of bad) {
    const b = run(a)
    assert(b.code === 2 && b.err.includes(msg) && b.log.length === 0, `"${a.join(' ') || '(nothing)'}": exit 2, "${msg}", and no request is made`)
  }
  const d = run(['small.wd3/Careers:Small Co', '--days', '3', '--small-ok'])
  assert(/^ADD\s/.test(line(d.out, 'Small Co')) && /3-day window/.test(d.out), '--days 3 keeps the roles posted 3 days ago')
  const d2 = run(['small.wd3/Careers:Small Co', '--days', '2', '--small-ok'])
  assert(/^THIN\s/.test(line(d2.out, 'Small Co')), '--days 2 leaves out the roles posted 3 days ago')
}
{
  const t0 = Date.now()
  run(['good.wd5/Careers:Good Co'])
  const took = Date.now() - t0
  assert(took >= 900, `two requests are at least about a second apart (the whole run took ${took} ms)`)
}

fs.rmSync(tmp, { recursive: true, force: true })
if (failures) { console.error(`\n${failures} assertion(s) failed.`); process.exit(1) }
console.log('\nAll probe-workday-board assertions passed.')
