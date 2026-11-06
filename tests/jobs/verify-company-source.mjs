#!/usr/bin/env node
// Release 24 -- scripts/verify-company-source.mjs, the command that checks an employer's job board before it goes into the registry.
// Fully offline: the script runs as a child process with a preloaded fake `fetch` (no request leaves the machine), and the fake writes every
// request it receives to a log so the test can count them. What is pinned:
//   - the script counts roles the way the hourly pull stores them (region rule, age window, roles with no place, roles with no date);
//   - one request per board and none for a candidate that is rejected before asking; no retry after a failure;
//   - the verdict for each kind of board, the 30-day window and its overrides, the options and their error messages, the list file.
//
// Run with: node tests/jobs/verify-company-source.mjs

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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ncj-verify-'))
const requestLog = path.join(tmp, 'requests.log')
const preload = path.join(tmp, 'fake-fetch.mjs')
fs.writeFileSync(preload, `
import fs from 'node:fs'
const now = Date.now(), day = 86400000, iso = ms => new Date(ms).toISOString()
const MB = 1048576
let id = 1
const role = (loc, ageDays, extra = {}) => ({ id: id++, title: extra.title || 'Role ' + id, content: extra.content || '<p>We are hiring.</p>', location: { name: loc }, absolute_url: 'https://example.test/' + id, first_published: ageDays === null ? null : iso(now - ageDays * day), updated_at: ageDays === null ? null : iso(now - ageDays * day) })
const many = (n, loc, ageDays, extra) => Array.from({ length: n }, () => role(loc, ageDays, extra))
// pads the answer to about \`bytes\` with one long description on a role outside the regions
const sized = (jobs, bytes) => { let json = JSON.stringify({ jobs }); if (bytes > json.length) { jobs.push(role('Austin, TX', 1, { content: 'x'.repeat(bytes - json.length) })); json = JSON.stringify({ jobs }) } return json }
const boards = {
  // 10 with no place, 5 London roles 45 days old, 3 with no date, 3 in Sydney two days old
  mixed: () => JSON.stringify({ jobs: [...many(10, 'Remote', 1), ...many(5, 'London, UK', 45), ...many(3, 'Bangalore', null), ...many(3, 'Sydney, Australia', 2)] }),
  addheavy: () => sized([...many(20, 'Bangalore', 3), ...many(20, 'London, UK', 3)], 6 * MB),     // 6 MB, 40 kept: 6.7 per MB
  household: () => sized([...many(5, 'Bangalore', 3), ...many(5, 'London, UK', 3)], 6 * MB),    // 6 MB, 10 kept: 1.7 per MB
  toobig: () => sized([...many(50, 'Bangalore', 3), ...many(50, 'London, UK', 3)], 16 * MB),
  recruiter: () => JSON.stringify({ jobs: many(10, 'Bangalore', 3, { content: '<p>This role is for one of our clients. We are hiring.</p>' }) }),
  // the phrase comes after 1,500 characters of description: only the first 900 are read, so this is an ordinary employer
  deepclient: () => JSON.stringify({ jobs: many(10, 'Bangalore', 3, { content: '<p>' + 'We build things people use every day. '.repeat(40) + 'This role is for one of our clients.</p>' }) }),
  // the wording is in the TITLE only (the description is an ordinary one)
  titleclient: () => JSON.stringify({ jobs: many(10, 'Bangalore', 3, { title: 'Confidential client - Senior Engineer' }) }),
  nonekept: () => JSON.stringify({ jobs: many(20, 'Austin, TX', 2) }),
  // roles that are both too old AND elsewhere: the pull checks the age first, so they are counted as too old
  oldabroad: () => JSON.stringify({ jobs: [...many(4, 'Austin, TX', 90), ...many(6, 'Bangalore', 3)] }),
  // Greenhouse sends the description HTML-ESCAPED: eight empty intro blocks make about 900 characters of escaped markup before the sentence
  escaped: () => { const esc = h => h.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); return JSON.stringify({ jobs: many(10, 'Bangalore', 3, { content: esc('<div class="content-intro"><p style="text-align:left"><span style="font-weight: 400;"></span></p></div>'.repeat(8) + '<p>This role is for one of our clients.</p>') }) }) },
  empty: () => JSON.stringify({ jobs: [] }),
  thin: () => JSON.stringify({ jobs: many(4, 'Bangalore', 3) }),
  addsmall: () => JSON.stringify({ jobs: [...many(2, 'Bangalore', 3), ...many(1, 'London, UK', 3)] }),
  ok: () => JSON.stringify({ jobs: many(8, 'Dubai, UAE', 4) }),
}
globalThis.fetch = async (url) => {
  fs.appendFileSync(process.env.FAKE_REQUEST_LOG, String(url) + '\\n')
  fs.appendFileSync(process.env.FAKE_REQUEST_LOG + '.t', Date.now() + '\\n') // when each request was made (the script must space them)
  const m = String(url).match(/boards\\/([^/]+)\\/jobs/)
  const slug = m ? decodeURIComponent(m[1]) : null
  if (slug === 'broken') return new Response('overloaded', { status: 503 }) // a status the hourly pull would retry (429, 502, 503, 504): the script must not
  if (!slug || !(slug in boards)) return new Response('{}', { status: 404 })
  return new Response(boards[slug](), { status: 200, headers: { 'content-type': 'application/json' } })
}
`)

function run(args, { env = {} } = {}) {
  fs.rmSync(requestLog, { force: true })
  fs.rmSync(requestLog + '.t', { force: true })
  const e = { ...process.env, FAKE_REQUEST_LOG: requestLog, ...env }
  delete e.JOB_MAX_AGE_DAYS
  delete e.JOB_REGIONS_KEEP_UNPLACED
  Object.assign(e, env)
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, 'scripts/verify-company-source.mjs', ...args], { cwd: repo, env: e, encoding: 'utf8', timeout: 120_000 })
  const requests = fs.existsSync(requestLog) ? fs.readFileSync(requestLog, 'utf8').split('\n').filter(Boolean) : []
  const times = fs.existsSync(requestLog + '.t') ? fs.readFileSync(requestLog + '.t', 'utf8').split('\n').filter(Boolean).map(Number) : []
  const lines = r.stdout.split('\n').filter(l => /^(ADD|ADD \(heavy\)|HOUSEHOLD|TOO HEAVY|RECRUITER|THIN|NONE|FAILED)\s/.test(l))
  return { code: r.status, out: r.stdout, err: r.stderr, lines, requests, times }
}
const lineOf = (res, slug) => res.lines.find(l => l.includes(`[greenhouse:${slug}]`)) || ''

try {
  // ------------------------------------------------------------ 1. the counting rules (what the hourly pull stores)
  {
    const json = path.join(tmp, 'mixed.json')
    const r = run(['greenhouse:mixed:Acme', '--json', json])
    const l = lineOf(r, 'mixed')
    assert(r.code === 0 && l.startsWith('ADD ') && r.requests.length === 1, 'a board of 21 roles is checked with ONE request and gets a verdict')
    assert(/21 roles: 6 kept \(3 undated\), 10 unplaced, 5 too old, 0 outside the regions/.test(l),
      `six roles are kept (3 in Sydney, 3 in Bangalore with no date: the pull stores undated roles), the 10 "Remote" roles are counted as unplaced and do not count toward the minimum, the five 45-day-old ones are too old (${l.slice(0, 200)})`)
    const j = JSON.parse(fs.readFileSync(json, 'utf8'))
    const row = j.results[0]
    assert(j.days === 30 && j.keep_unplaced === true && row.kept === 6 && row.kept_undated === 3 && row.unplaced === 10 && row.too_old === 5 && row.outside_regions === 0 && row.total === 21 && row.name === 'Acme',
      'the JSON file carries the window (30 days), the unplaced setting and every count')
    assert(r.out.includes('(30-day window)'), 'the summary line names the window')

    const r60 = run(['greenhouse:mixed', '--days', '60'])
    assert(/: 11 kept \(3 undated\), 10 unplaced, 0 too old/.test(lineOf(r60, 'mixed')) && r60.out.includes('(60-day window)'), '--days 60 keeps the five 45-day-old roles too (11 kept)')
    const rEnv = run(['greenhouse:mixed'], { env: { JOB_MAX_AGE_DAYS: '60' } })
    assert(/: 11 kept/.test(lineOf(rEnv, 'mixed')), 'JOB_MAX_AGE_DAYS in the shell is honoured when --days is not given (the code default of 60 is NOT assumed when it is unset: see the 30 days above)')
    const rEq = run(['greenhouse:mixed', '--days=60'])
    assert(/: 11 kept/.test(lineOf(rEq, 'mixed')), '--days=60 is read the same as --days 60')
    const rOff = run(['greenhouse:mixed'], { env: { JOB_REGIONS_KEEP_UNPLACED: 'off' } })
    assert(/: 6 kept \(3 undated\), 0 unplaced, 5 too old, 10 outside the regions/.test(lineOf(rOff, 'mixed')), 'with JOB_REGIONS_KEEP_UNPLACED=off the pull drops roles with no place, and so does the script (outside the regions, not unplaced)')
  }

  // ------------------------------------------------------------ 2. one verdict for each kind of board, one request each
  {
    const slugs = ['addheavy', 'household', 'toobig', 'recruiter', 'nonekept', 'empty', 'thin', 'addsmall', 'ok', 'missing', 'broken', 'deepclient']
    const r = run(slugs.map(s => `greenhouse:${s}`))
    const v = Object.fromEntries(slugs.map(s => [s, lineOf(r, s).slice(0, 11).trim()]))
    assert(v.addheavy === 'ADD (heavy)' && v.household === 'HOUSEHOLD' && v.toobig === 'TOO HEAVY' && v.recruiter === 'RECRUITER' && v.nonekept === 'NONE' && v.empty === 'FAILED' && v.thin === 'THIN' && v.addsmall === 'THIN' && v.ok === 'ADD' && v.missing === 'FAILED' && v.broken === 'FAILED' && v.deepclient === 'ADD',
      `verdicts: heavy answer with density -> ADD (heavy); heavy and thin -> HOUSEHOLD; 16 MB -> TOO HEAVY; client listings -> RECRUITER; no role in the regions -> NONE; empty, 404 and 503 -> FAILED; 4 kept -> THIN; 3 kept -> THIN; plain -> ADD; "one of our clients" only after the first 900 characters -> ADD (${JSON.stringify(v)})`)
    assert(/6\.\d+ kept roles per MB: add it with "heavy": true/.test(lineOf(r, 'addheavy')) && /MB, 40 kept|: 40 kept/.test(lineOf(r, 'addheavy')), 'the heavy verdict says why and what to do')
    assert(r.requests.length === slugs.length, `exactly one request per board, and none repeated after the 503 (the hourly pull would retry that status; ${r.requests.length} requests for ${slugs.length} boards)`)
    const gaps = r.times.slice(1).map((t, k) => t - r.times[k])
    assert(gaps.length === slugs.length - 1 && gaps.every(g => g >= 690), `the boards are asked one at a time, at least 700 ms apart (smallest gap ${gaps.length ? Math.min(...gaps) : 'n/a'} ms, ${gaps.length} gaps)`)
    assert(r.out.split('\n').filter(Boolean).at(-1) === '12 boards checked (30-day window): 1 ADD (heavy), 1 HOUSEHOLD, 1 TOO HEAVY, 1 RECRUITER, 1 NONE, 3 FAILED, 2 THIN, 2 ADD', `the last line counts the verdicts (${r.out.split('\n').filter(Boolean).at(-1)})`)
    const small = run(['greenhouse:addsmall', '--small-ok'])
    assert(small.lines[0].startsWith('ADD '), '--small-ok accepts three kept roles (India-first startups, Australian and UAE employers)')
  }

  // ------------------------------------------------------------ 3. the other two ATS names reach their own API
  {
    const r = run(['lever:acme', 'ashby:acme'])
    assert(r.requests.length === 2 && r.requests[0].startsWith('https://api.lever.co/v0/postings/acme') && r.requests[1].startsWith('https://api.ashbyhq.com/posting-api/job-board/acme'),
      `lever: and ashby: go to their own public API (${r.requests.join(' , ')})`)
  }

  // ------------------------------------------------------------ 4. the list file, the options and their error messages
  {
    const list = path.join(tmp, 'list.txt')
    fs.writeFileSync(list, ['# a header', 'greenhouse:ok   # checked 6 Nov', '', '   greenhouse:thin   ', 'lever:', 'ashby:bar#x', 'workday:big', 'greenhouse:Foo Corp:x', ''].join('\r\n'))
    const r = run(['--file', list])
    const byName = n => r.lines.find(l => l.includes(n)) || ''
    assert(r.code === 0 && r.lines.length === 6, `the file gives six candidates (comments, blank lines, CRLF and trailing "# ..." are dropped): ${r.lines.length}`)
    assert(byName('[greenhouse:ok]').startsWith('ADD ') && byName('[greenhouse:thin]').startsWith('THIN'), 'a trailing comment does not become part of the board name')
    assert(/has no board name/.test(byName('lever:')) && /not a board name/.test(byName('bar#x')) && /not one of greenhouse, lever, ashby/.test(byName('workday:big')) && /not a board name/.test(byName('Foo Corp')),
      'an empty board name, a name with a # in it, a paged ATS and a name with a space each get their own clear message')
    assert(r.requests.length === 2, `and not one request is made for them (${r.requests.length} requests, for the two good boards)`)

    const bad = (args, re, what) => {
      const x = run(args)
      assert(x.code === 2 && re.test(x.err) && x.requests.length === 0, `${what} -> exit 2, a message, no request (${(x.err.split('\n')[0] || '').slice(0, 90)})`)
    }
    bad([], /no board given/, 'no board at all')
    bad(['greenhouse:ok', '--json'], /--json needs a value/, '--json with no value')
    bad(['greenhouse:ok', '--json', '--small-ok'], /--json needs a value/, '--json followed by another option')
    bad(['--file'], /--file needs a value/, '--file with no value')
    bad(['--file', path.join(tmp, 'nope.txt')], /cannot read/, 'a list file that does not exist')
    bad(['greenhouse:ok', '--days', 'abc'], /--days needs a whole number/, '--days abc')
    bad(['greenhouse:ok', '--days', '0'], /--days needs a whole number/, '--days 0')
    bad(['greenhouse:ok', '--days', '366'], /--days needs a whole number/, '--days 366')
    bad(['greenhouse:ok', '--foo'], /unknown option --foo/, 'an unknown option')
    bad(['greenhouse:ok', '--days', '13'], /--days needs a whole number of days from 14 to 365/, '--days 13 (the pull never uses a window under 14 days)')
    const edge = [run(['greenhouse:ok', '--days', '14']), run(['greenhouse:ok', '--days', '365'])]
    assert(edge.every(x => x.code === 0 && x.lines[0].startsWith('ADD ')) && edge[0].out.includes('(14-day window)') && edge[1].out.includes('(365-day window)'), '--days 14 and --days 365 are accepted (the range the pull itself accepts)')
    const help = run(['--help'])
    assert(help.code === 0 && /usage: node scripts\/verify-company-source\.mjs/.test(help.out), '--help prints the usage and exits 0')
  }

  // ------------------------------------------------------------ 5. the pull's own order, escaped text, one request whatever the shell says, exit codes
  {
    const o = run(['greenhouse:oldabroad'])
    assert(/10 roles: 6 kept, 0 unplaced, 4 too old, 0 outside the regions/.test(lineOf(o, 'oldabroad')), `a role that is both too old and elsewhere counts as too old, as in the pull, which checks the age first (${lineOf(o, 'oldabroad').slice(0, 130)})`)
    const e = run(['greenhouse:escaped'])
    assert(lineOf(e, 'escaped').startsWith('RECRUITER') && /100% of the kept roles/.test(lineOf(e, 'escaped')),
      `the sentence "This role is for one of our clients" is found in an escaped Greenhouse description even behind about 900 characters of escaped markup (${lineOf(e, 'escaped').slice(0, 60)}...)`)
    const tc = run(['greenhouse:titleclient'])
    assert(lineOf(tc, 'titleclient').startsWith('RECRUITER') && /100% of the kept roles/.test(lineOf(tc, 'titleclient')), `a listing that says "Confidential client" only in its title is found too (${lineOf(tc, 'titleclient').slice(0, 60)}...)`)
    const r3 = run(['greenhouse:broken'], { env: { COMPANY_SOURCE_HTTP_RETRIES: '3' } })
    assert(r3.requests.length === 1, `one request per board even when the shell has the production retry setting (${r3.requests.length} request with COMPANY_SOURCE_HTTP_RETRIES=3)`)
    const allFailed = run(['greenhouse:missing', 'greenhouse:broken'])
    assert(allFailed.code === 1 && /every board FAILED/.test(allFailed.err) && allFailed.lines.length === 2, `when every board FAILED the exit code is 1 and the reason is on stderr (${allFailed.code})`)
    const someFailed = run(['greenhouse:missing', 'greenhouse:ok'])
    assert(someFailed.code === 0, 'when only some boards FAILED the exit code is 0')
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}

if (failures > 0) {
  console.error(`\n${failures} assertion(s) failed.`)
  process.exit(1)
}
console.log('\nAll verify-company-source assertions passed.')
