// The public Status page may only say what it has just checked (lib/site-status.js, app/status/page.jsx).
// It used to show fourteen fixed "Operational" rows, an "All systems operational" banner, "Live status for every service" and
// "No incidents reported" for the last 90 days, none of it checked by anything.
//
// Run: node tests/policy/status-page.test.mjs   (npm run test:status-page)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkSite, resetSiteStatusCache, DATABASE_TIMEOUT_MS, CACHE_MS } from '../../lib/site-status.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
let passed = 0
let failed = 0
function check(cond, label, detail) {
  if (cond) { passed++; return true }
  failed++
  console.error(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`)
  return false
}
function section(name) { console.log(`\n== ${name}`) }
// A check that never ends (a ping with no time limit) must fail the test loudly, not hang the run.
setTimeout(() => { console.error('FAIL: the test did not finish in 20 s (a check without a time limit hangs on a database that never answers)'); process.exit(1) }, 20000).unref()

// ---------------------------------------------------------------------------------------------------------------------
section('the check says what the database did')
{
  resetSiteStatusCache()
  const up = await checkSite({ ping: async () => {} })
  check(up.web === 'operational' && up.database === 'operational', 'a database that answers is "operational"', JSON.stringify(up))
  check(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(up.checked_at), 'the answer carries the time of the check as an ISO date', up.checked_at)

  resetSiteStatusCache()
  const down = await checkSite({ ping: async () => { throw new Error('connection refused mongodb+srv://user:secret@cluster.example.net') } })
  check(down.database === 'unavailable' && down.web === 'operational', 'a database that fails is "unavailable" (the website itself still answers)', JSON.stringify(down))
  check(!JSON.stringify(down).includes('secret') && !JSON.stringify(down).includes('mongodb+srv') && !JSON.stringify(down).toLowerCase().includes('refused'),
    'the answer never carries the driver error (a connection error can echo part of a connection string)', JSON.stringify(down))

  resetSiteStatusCache()
  const syncThrow = await checkSite({ ping: () => { throw new Error('thrown before any promise') } })
  check(syncThrow.database === 'unavailable', 'a ping that throws at once (not a rejected promise) is "unavailable", and checkSite does not throw', JSON.stringify(syncThrow))

  resetSiteStatusCache()
  const noPing = await checkSite({})
  check(noPing.database === 'unavailable', 'with no ping function nothing is claimed: "unavailable", not "operational"', JSON.stringify(noPing))
}

// ---------------------------------------------------------------------------------------------------------------------
section('a database that hangs is "unavailable" after the time limit, and costs one wait')
{
  resetSiteStatusCache()
  let pings = 0
  const hang = () => { pings++; return new Promise(() => {}) }
  const t0 = Date.now()
  const results = await Promise.all([1, 2, 3, 4, 5].map(() => checkSite({ ping: hang, timeoutMs: 120 })))
  const took = Date.now() - t0
  check(results.every(r => r.database === 'unavailable'), 'five visitors at once all get "unavailable" from a hung database', JSON.stringify(results.map(r => r.database)))
  check(pings === 1, 'and the five share ONE ping (a crowd does not pile on a database that is already struggling)', `pings=${pings}`)
  check(took >= 100 && took < 1000, 'the wait is the time limit, not for ever', `took ${took} ms`)
  check(DATABASE_TIMEOUT_MS === 2000, 'the production time limit is two seconds, as the page says', String(DATABASE_TIMEOUT_MS))
}

// ---------------------------------------------------------------------------------------------------------------------
section('the answer is kept for thirty seconds, then asked again')
{
  resetSiteStatusCache()
  let pings = 0
  let clock = 1_000_000
  const now = () => clock
  const ping = async () => { pings++ }
  await checkSite({ ping, now })
  clock += 10_000
  await checkSite({ ping, now })
  check(pings === 1, 'a second visitor 10 s later is served the stored answer', `pings=${pings}`)
  clock += CACHE_MS
  await checkSite({ ping, now })
  check(pings === 2, 'a visitor after the cache time asks the database again', `pings=${pings}`)
  check(CACHE_MS === 30_000, 'the cache time is thirty seconds', String(CACHE_MS))

  // The database goes down after an answer was stored: the page must notice once the stored answer expires.
  resetSiteStatusCache()
  clock = 5_000_000
  let healthy = true
  const flaky = async () => { if (!healthy) throw new Error('down') }
  const first = await checkSite({ ping: flaky, now })
  healthy = false
  const stored = await checkSite({ ping: flaky, now })
  clock += CACHE_MS + 1
  const after = await checkSite({ ping: flaky, now })
  check(first.database === 'operational' && stored.database === 'operational' && after.database === 'unavailable',
    'an outage shows up on the first check after the stored answer expires', JSON.stringify([first.database, stored.database, after.database]))

  // A clock that jumps backwards must not freeze an old answer in place.
  resetSiteStatusCache()
  clock = 9_000_000
  let calls = 0
  await checkSite({ ping: async () => { calls++ }, now })
  clock -= 3_600_000
  await checkSite({ ping: async () => { calls++ }, now })
  check(calls === 2, 'a clock that goes backwards does not keep serving a stored answer', `calls=${calls}`)
}

// ---------------------------------------------------------------------------------------------------------------------
section('the page itself')
{
  const src = fs.readFileSync(path.join(ROOT, 'app/status/page.jsx'), 'utf8')
  check(/export const dynamic = 'force-dynamic'/.test(src), 'the page is built for each visit, not once at build time (a build-time page would be a frozen picture)')
  check(/checkSite\(\{\s*ping:/.test(src) && /db\.command\(\{\s*ping:\s*1\s*\}\)/.test(src), 'the page runs the check and pings the real database')
  const banned = [
    [/All systems operational/i, 'the fixed banner "All systems operational"'],
    [/Live status for every service/i, 'the promise of "live status for every service"'],
    [/No incidents reported/i, '"No incidents reported"'],
    [/None scheduled/i, 'the fixed "None scheduled" maintenance line'],
    [/72 hours in advance/i, 'the 72-hour maintenance promise'],
    [/public post-?mortem/i, 'the promise of a public post-mortem within 24 hours'],
    [/six intelligence engines/i, 'the six "intelligence engines" nobody monitors'],
    [/\bOperational\b/, 'a fixed "Operational" label (the only words allowed are Answering / Not answering, chosen by the check)'],
    [/Authentication \(Clerk\)|Primary text model provider|Fallback text model provider|Prompt \/ rubric library/i, 'rows for services that are not checked']
  ]
  for (const [re, what] of banned) check(!re.test(src), `the page no longer carries ${what}`)
  check(/not answering/i.test(src) && /answering/i.test(src), 'the page has a wording for both outcomes (answering / not answering)')
  check(/We do not run a separate monitor/.test(src), 'the page says in words what it does not monitor')
  check(/We do not keep a public incident history yet/.test(src), 'the page says plainly that there is no incident history yet')
  check(!/Updated \{/.test(src) && /Checked \{checkedAt\}/.test(src), 'the time on the page is the time of the check, not the time it was rendered ("Checked", not "Updated")')
}

// ---------------------------------------------------------------------------------------------------------------------
section('the page descriptions do not claim a state either')
{
  const src = fs.readFileSync(path.join(ROOT, 'app/status/page.jsx'), 'utf8')
  const meta = src.slice(src.indexOf('export const metadata'), src.indexOf('async function pingDatabase'))
  check(!/operational/i.test(meta), 'the search-result and share-card descriptions do not say "operational" (they cannot know)')
  check(/title: 'System Status'/.test(meta), 'the page title is still System Status')
}

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
