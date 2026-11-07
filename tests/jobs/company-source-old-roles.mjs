#!/usr/bin/env node
// Release 29 -- "the same too-old roles are not paid for again every hour" (services/jobs/sources/old-role-cache.js, read and written by
// adapters/workday.adapter.js, owned by company-source.service.js).
//
// The evidence (7 Nov 2026): the hourly pull spent 700 to 1,100 detail calls a pull in a steady state in which the store did not grow. A Workday role is
// dated only by its detail call; a role older than the window is never stored, so it stayed "unknown" and was fetched again, every hour: the page where the
// list crosses the window line (a page is fetched as a whole), every old role of a list whose order cannot be trusted (Cisco, Adobe), and the first role
// of each spot-check page (never handed back as a job, so nothing could learn it). The fix is a short memory of roles found older than the window.
//
//   A. the Workday adapter with a memory in hand -- the numbers of a normal list and of a mixed-order list, what the memory must NOT do (hide a new role,
//                                                 hide a re-posted or renamed one, outlive a wider window, hide a young role far down the list, touch a
//                                                 stored role, spend or save budget wrongly), and every way the view can be missing or wrong
//   B. the service -- pull after pull on one board: the memory fills, a restart empties it, the switch turns it off, companies are separate, a week
//                     from the last look-up, a wider window needs no flush, a full memory only costs calls; the board's size and the too-old figure
//                     stay what they were (the closure rule's sharp-drop check compares the board with the last pull's), stored roles still refreshed,
//                     and a role that leaves the list still closes on schedule
//   C. a whole run (ingestAll on the real registry) -- the paging block, the log line, the schedule's summary
//
// Fully offline: every network call is a stubbed global.fetch (tests/_support/fake-ats.mjs), every Mongo call an in-memory fake.
// Run with: node tests/jobs/company-source-old-roles.mjs

// Read once at module load by the modules below -- set BEFORE they are imported (see company-source-paging.mjs).
process.env.COMPANY_SOURCE_HTTP_RETRIES = '0'
process.env.COMPANY_SOURCE_HOST_SPACING_MS = '0'
process.env.COMPANY_SOURCE_INGEST_CONCURRENCY = '1'
process.env.COMPANY_SOURCE_DETAIL_CONCURRENCY = '4'
// These tests are about detail calls and the age window with fake employers whose roles sit in any city: the region rule has its own suites.
process.env.JOB_REGIONS = 'ALL'
const savedSwitch = process.env.COMPANY_SOURCE_OLD_ROLE_MEMORY
const savedAge = process.env.JOB_MAX_AGE_DAYS
delete process.env.COMPANY_SOURCE_OLD_ROLE_MEMORY // the default: on
delete process.env.JOB_MAX_AGE_DAYS // the default window: 60 days (the fakes' "old" roles are 70 days and more, "recent" ones under 56)

const { workdayAdapter } = await import('../../services/jobs/sources/adapters/workday.adapter.js')
const { resolveRunLimits } = await import('../../services/jobs/sources/listing-window.js')
const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js')
const { createOldRoleCache } = await import('../../services/jobs/sources/old-role-cache.js')
const { summarizeRun } = await import('../../services/jobs/sources/pull-schedule.js')
const { FakeDb } = await import('../_support/fake-mongo.mjs')
const { DAY_MS, NOW, isoAgo, fakeWorkday, recent, old } = await import('../_support/fake-ats.mjs')

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}
const originalFetch = global.fetch
const setEnv = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = String(v) }
const L = (o = {}) => ({ ...resolveRunLimits({}), ...o })
const ids = jobs => jobs.map(j => j.source_job_id)

const wdCompany = { company: 'FakeWd', tenant: 'fakewd', wd_shard: 'wd5', site_name: 'Careers', careers_url: 'https://fakewd.example/careers', source_identifier: 'fakewd', ats_provider: 'workday', ingestion_adapter: 'workday', enabled: true }
const otherCompany = { ...wdCompany, company: 'OtherWd', tenant: 'otherwd', source_identifier: 'otherwd', careers_url: 'https://otherwd.example/careers' }
const wdSource = 'direct:workday:fakewd/Careers'

async function wd(rows, { ctx = {}, fake: fakeOpts = {}, company = wdCompany } = {}) {
  const f = fakeWorkday(rows, fakeOpts)
  global.fetch = f.handler
  const out = await workdayAdapter.fetchJobs({ companyName: company.company, careersUrl: company.careers_url, company, ctx: { nowMs: NOW, limits: L({ workdayDetailBudget: 100000 }), ...ctx } })
  return { ...out, calls: f.calls }
}
/** the roles we store, as the adapter is told: the stored copy of a role the list shows unchanged */
const knownWd = (rows, pick = () => true) => new Map(rows.filter(pick).map(r => [r.id, { title: r.title || `Role ${r.id}`, location: r.loc || 'Austin, TX', posted_at: isoAgo(r.age), date_unknown: false, detail_ok: true }]))
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

try {
  // ================================================================ A. the Workday adapter with a memory in hand
  console.log('\n--- A. Workday adapter with a memory ---')
  {
    // A1. a normal list: 60 roles in the window (all stored), then 400 older ones. Every hour the pull pays for the boundary page (20 old roles) and for the
    // first role of each of the four spot-check pages (offsets 80, 200, 320, 440): 24 detail calls for nothing.
    const rows = [...recent(60), ...old(400)]
    const known = knownWd(rows, r => !r.id.startsWith('O'))
    const base = await wd(rows, { ctx: { knownJobs: known } })
    assert(base.calls.detail.length === 24 && base.meta.details_fetched === 20 && base.meta.sentinel_pages === 4 && base.meta.list_pages === 8 && base.meta.stopped_early === true && base.meta.complete === true, 'A1: without a memory the steady-state pull of this board costs 24 detail calls (20 on the boundary page + 4 spot checks) for roles that are never stored')
    assert(base.meta.details_old_skipped === 0 && base.meta.old_from_memory === 0, 'A1: ...and says no call was saved by a memory')
    const mem = createOldRoleCache()
    const p1 = await wd(rows, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(p1.calls.detail.join() === base.calls.detail.join() && ids(p1.jobs).join() === ids(base.jobs).join() && p1.meta.details_old_skipped === 0, 'A1: the FIRST pull with an empty memory makes exactly the same calls and returns exactly the same roles')
    assert(mem.size === 24 && p1.calls.detail.every(id => mem.get('s', id)), 'A1: ...and leaves the 24 roles it paid for in the memory (the 20 boundary roles AND the 4 spot-check roles, which are never handed back as jobs)')
    const spotOffsets = p1.calls.list.slice(4)
    assert(spotOffsets.join() === '80,200,320,440' && spotOffsets.every(o => mem.get('s', rows[o].id)), 'A1: the spot-check roles remembered are the first roles of the pages at offsets 80, 200, 320 and 440')
    const p2 = await wd(rows, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(p2.calls.detail.length === 0 && p2.meta.details_fetched === 0, 'A1: the NEXT pull makes no detail call at all (24 saved, every hour)')
    assert(p2.meta.details_old_skipped === 24 && p2.meta.old_from_memory === 20 && p2.jobs.length === 0, 'A1: it reports 24 calls saved, 20 of them for listed roles, and no longer hands the 20 boundary roles back to be dropped')
    assert(same(p2.meta.seen_ids, base.meta.seen_ids) && p2.meta.complete === true && p2.meta.stopped_early === true && p2.meta.list_pages === base.meta.list_pages && p2.meta.sentinel_pages === 4 && p2.meta.listings_seen === base.meta.listings_seen && p2.meta.known_too_old === 0, 'A1: and everything else is as before: the same 60 roles seen, a COMPLETE pull that stopped early at the same line after the same 8 list pages (4 of them spot checks)')
    const p3 = await wd(rows, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(p3.calls.detail.length === 0 && p3.meta.details_old_skipped === 24 && mem.size === 24, 'A1: and it stays that way, pull after pull, with nothing more added to the memory')
  }
  {
    // A2. a list whose order cannot be trusted (Cisco, Adobe): old and young roles mixed, so the pull reads the list to its end and pays for every old role
    const rows = Array.from({ length: 150 }, (_, i) => ({ id: `U${i}`, age: i % 3 === 0 ? 70 + i : i % 25 })) // every third role is old
    const known = knownWd(rows, r => r.age < 60)
    const base = await wd(rows, { ctx: { knownJobs: known } })
    assert(base.calls.detail.length === 50 && base.meta.stopped_early === false && base.meta.complete === true && base.meta.list_pages === 8 && base.meta.seen_ids.length === 100, 'A2: a mixed-order list of 150 roles (100 stored, 50 old): the whole list is read and the 50 old roles cost 50 detail calls, every pull')
    const mem = createOldRoleCache()
    const p1 = await wd(rows, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(p1.calls.detail.length === 50 && mem.size === 50, 'A2: pull 1 pays for them once and remembers all 50')
    const p2 = await wd(rows, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(p2.calls.detail.length === 0 && p2.meta.details_old_skipped === 50 && p2.meta.old_from_memory === 50 && p2.jobs.length === 0, 'A2: pull 2 pays nothing: 50 calls saved')
    assert(same(p2.meta.seen_ids, base.meta.seen_ids) && p2.meta.stopped_early === false && p2.meta.complete === true && p2.meta.list_pages === 8 && p2.meta.listings_seen === 150, 'A2: the whole list is still read to its end and the pull is still complete (the order of this list is still not trusted)')
  }
  {
    // A3. the memory never hides a NEW role: it only knows the old ones
    const rows = [...recent(60), ...old(400)]
    const known = knownWd(rows, r => !r.id.startsWith('O'))
    const mem = createOldRoleCache()
    await wd(rows, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    const next = rows.map(r => (r.id === 'R5' ? { id: 'NEW1', age: 4 } : r)) // the employer took R5 down and posted NEW1 in its place (the same age, so the list stays in date order)
    const p = await wd(next, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(p.calls.detail.join() === 'NEW1' && ids(p.jobs).join() === 'NEW1' && p.meta.details_old_skipped === 24 && p.meta.seen_ids.length === 59, 'A3: a new role in the list is fetched at once (one call) while the 24 remembered old roles still cost nothing')
    assert(Date.parse(p.jobs[0].posted_at) >= NOW - 5 * DAY_MS, 'A3: ...and it comes back with the date of its own detail')
  }
  {
    // A3b. the REAL shape of an hour: a role is posted at the top, so everything moves down one place. The old roles are remembered by id, wherever they sit, so
    // the boundary page costs nothing; but each spot-check page now starts with the role that used to be its second, which nobody has looked at yet.
    const rows = [...recent(60), ...old(400)]
    const known = knownWd(rows, r => !r.id.startsWith('O'))
    const mem = createOldRoleCache()
    await wd(rows, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    const shifted = [{ id: 'NEW1', age: 0 }, ...rows]
    const a = await wd(shifted, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(a.calls.list.slice(4).join() === '80,200,340,460', 'A3b: setup: with one more role the last page is at offset 460, so the spot checks move to the pages at 80, 200, 340 and 460')
    assert(a.calls.detail.join() === 'NEW1,O139,O279,O399' && ids(a.jobs).join() === 'NEW1' && a.meta.old_from_memory === 19 && a.meta.details_old_skipped === 20, 'A3b: a role posted at the top: 4 calls instead of 24 (the new role, and the first roles of three spot-check pages that moved); the boundary page (19 old roles) and the first spot-check role are remembered, and only the new role comes back as a job')
    const known2 = new Map([...known, ['NEW1', { title: 'Role NEW1', location: 'Austin, TX', posted_at: isoAgo(0), date_unknown: false, detail_ok: true }]])
    const b = await wd(shifted, { ctx: { knownJobs: known2, oldRoles: mem.forSource('s') } })
    assert(b.calls.detail.length === 0 && b.meta.details_old_skipped === 23, 'A3b: and once NEW1 is stored and the new spot-check roles are remembered, the same list costs nothing')
  }
  {
    // A4. a role that is RE-POSTED (remembered as 70 days old, the list now says "Posted Today") is fetched again
    const small = [{ id: 'N1', age: 1 }, { id: 'X1', age: 70 }]
    const known = knownWd(small, r => r.id === 'N1')
    const mem = createOldRoleCache()
    const a = await wd(small, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(a.calls.detail.join() === 'X1' && mem.get('s', 'X1') && !mem.get('s', 'N1'), 'A4: pull 1: the old role X1 is fetched and remembered; the stored role N1 is not (it is judged from the database)')
    const b = await wd(small, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(b.calls.detail.length === 0 && b.meta.details_old_skipped === 1, 'A4: pull 2: X1 is skipped from the memory')
    const reposted = [{ id: 'N1', age: 1 }, { id: 'X1', age: 0 }]
    const c = await wd(reposted, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(c.calls.detail.join() === 'X1' && c.meta.details_old_skipped === 0 && ids(c.jobs).join() === 'X1' && Date.parse(c.jobs[0].posted_at) >= NOW - DAY_MS, 'A4: the employer re-posts X1 ("Posted Today" over a date 70 days back): it is fetched again and comes back with its new, in-window date')
    const yesterday = [{ id: 'N1', age: 1 }, { id: 'X1', age: 3 }]
    const d = await wd(yesterday, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(d.calls.detail.join() === 'X1' && ids(d.jobs).join() === 'X1', 'A4: ...and so is a re-post that shows "Posted 3 Days Ago"')
  }
  {
    // A5. a role whose TITLE changed is fetched again; the memory then holds the new title
    const mk = title => [{ id: 'N1', age: 1 }, { id: 'X1', age: 70, title }]
    const known = knownWd(mk('Analyst'), r => r.id === 'N1')
    const mem = createOldRoleCache()
    await wd(mk('Analyst'), { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    const again = await wd(mk('Analyst'), { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(again.calls.detail.length === 0 && again.meta.details_old_skipped === 1, 'A5: the same title: skipped')
    const renamed = await wd(mk('Senior Analyst'), { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(renamed.calls.detail.join() === 'X1' && renamed.meta.details_old_skipped === 0 && mem.get('s', 'X1').title === 'Senior Analyst', 'A5: the title changed on the list: the role is fetched again, and the memory now holds the new title')
    const after = await wd(mk('Senior Analyst'), { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(after.calls.detail.length === 0 && after.meta.details_old_skipped === 1, 'A5: and the next pull skips it again')
    const spaced = await wd(mk('  senior   ANALYST '), { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(spaced.calls.detail.length === 0, 'A5: titles are compared the way stored roles are (case and spacing do not matter)')
  }
  {
    // A6. a WIDER window needs no flush: a role remembered as 70 days old is inside a 100-day window
    const small = [{ id: 'N1', age: 1 }, { id: 'X1', age: 70 }]
    const known = knownWd(small, r => r.id === 'N1')
    const mem = createOldRoleCache()
    await wd(small, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    const wide = await wd(small, { ctx: { knownJobs: known, oldRoles: mem.forSource('s'), windowDays: 100 } })
    assert(wide.calls.detail.join() === 'X1' && wide.meta.details_old_skipped === 0 && ids(wide.jobs).join() === 'X1', 'A6: with JOB_MAX_AGE_DAYS raised to 100 the remembered date is inside the window: the role is fetched and handed back to be stored')
    const back = await wd(small, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(back.calls.detail.length === 0 && back.meta.details_old_skipped === 1, 'A6: and back at 60 days the memory (never touched by the wide pull) still applies')
    const fill = createOldRoleCache()
    await wd(small, { ctx: { knownJobs: known, oldRoles: fill.forSource('s'), windowDays: 100 } })
    assert(fill.size === 0, 'A6: a role inside the window is never written to the memory (nothing is remembered for a 100-day window about a 70-day-old role)')
  }
  {
    // A7. a detail call that FAILS teaches nothing: the role is not remembered
    const small = [{ id: 'N1', age: 1 }, { id: 'X1', age: 70 }]
    const known = knownWd(small, r => r.id === 'N1')
    const mem = createOldRoleCache()
    const bad = await wd(small, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') }, fake: { failDetailFor: new Set(['X1']) } })
    assert(bad.calls.detail.join() === 'X1' && bad.meta.details_failed === 1 && mem.size === 0, 'A7: X1\'s detail call fails (HTTP 500): nothing is remembered')
    const good = await wd(small, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(good.calls.detail.join() === 'X1' && mem.size === 1, 'A7: the next pull fetches it again and now remembers it')
  }
  {
    // A7b. a spot-check role whose detail call fails teaches nothing either, and the early stop is not claimed on its word
    const rows = [...recent(60), ...old(400)]
    const known = knownWd(rows, r => !r.id.startsWith('O'))
    const mem = createOldRoleCache()
    const p = await wd(rows, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') }, fake: { failDetailFor: new Set(['O20']) } }) // O20 starts the first spot-check page (offset 80)
    assert(p.meta.stopped_early === false && p.meta.sentinel_pages === 1 && p.meta.complete === true, 'A7b: the first spot check cannot read its role: the order is not verified, the pull reads on to the end of the list (and is complete)')
    assert(mem.get('s', 'O20') === undefined && mem.get('s', 'O0') !== undefined && mem.get('s', 'O21') !== undefined, 'A7b: the role whose call failed is not remembered; the others are')
  }
  {
    // A8. budget: a remembered role costs no detail call and no budget, and is never "deferred"
    const rows = [...Array.from({ length: 5 }, (_, i) => ({ id: `N${i}`, age: 1 + i })), ...Array.from({ length: 5 }, (_, i) => ({ id: `O${i}`, age: 70 + i }))]
    const mem = createOldRoleCache()
    await wd(rows, { ctx: { oldRoles: mem.forSource('s') } }) // nothing stored yet: all 10 fetched, the 5 old ones remembered
    assert(mem.size === 5, 'A8: setup: the 5 old roles are remembered')
    const withMem = await wd(rows, { ctx: { oldRoles: mem.forSource('s'), limits: L({ workdayDetailBudget: 3 }) } })
    assert(withMem.meta.details_fetched === 3 && withMem.meta.details_deferred === 2 && withMem.meta.details_old_skipped === 5 && withMem.meta.truncated_reason === 'detail_budget' && withMem.meta.complete === false, 'A8: with a budget of 3, the 3 new roles are fetched, the other 2 are deferred, and the 5 remembered roles are neither fetched nor deferred nor charged')
    const without = await wd(rows, { ctx: { limits: L({ workdayDetailBudget: 3 }) } })
    assert(without.meta.details_fetched === 3 && without.meta.details_deferred === 7, 'A8: (without the memory the same budget defers 7: the 5 old roles wait for a next run in which they would be paid for again)')
    const seven = await wd(rows, { ctx: { oldRoles: mem.forSource('s'), limits: L({ workdayDetailBudget: 5 }) } })
    assert(seven.meta.details_fetched === 5 && seven.meta.details_deferred === 0 && seven.meta.complete === true, 'A8: a budget of 5 now covers the whole board: 5 new roles, 5 remembered ones free')
  }
  {
    // A9. the order check is not weakened: a young role far down the list is still found (the spot check at offset 320 sees a "Posted 2 Days Ago" label)
    const rows = [...recent(60), ...old(400)].map((r, i) => (i === 320 ? { id: 'LATE', age: 2 } : r))
    const known = knownWd(rows, r => !r.id.startsWith('O') && r.id !== 'LATE')
    const mem = createOldRoleCache()
    const p1 = await wd(rows, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(p1.meta.stopped_early === false && p1.meta.complete === true && p1.meta.truncated_reason === null && ids(p1.jobs).includes('LATE'), 'A9: pull 1: the spot check finds the young role at offset 320, the order is distrusted, the list is read to its end and LATE is fetched')
    const fetchedOld = p1.calls.detail.filter(id => id.startsWith('O')).length
    assert(fetchedOld > 300, `A9: pull 1 paid for ${fetchedOld} old roles on the way`)
    const p2 = await wd(rows, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(p2.meta.stopped_early === false && p2.meta.complete === true && ids(p2.jobs).join() === 'LATE' && p2.calls.detail.join() === 'LATE', 'A9: pull 2 reaches the same verdict (the order is still distrusted, the list is read to its end) and fetches only LATE: every old role is remembered')
    assert(p2.meta.details_old_skipped >= fetchedOld - 1 && p2.meta.list_pages === p1.meta.list_pages, 'A9: the whole list was paged again (same number of list pages); only the detail calls are gone')
  }
  {
    // A10. a STORED role is never judged by the memory, whatever it says
    const rows = [...recent(60), ...old(400)]
    const known = knownWd(rows, r => !r.id.startsWith('O'))
    const mem = createOldRoleCache()
    mem.add('s', 'R3', 1, 'Role R3') // the memory (wrongly) holds an ancient date for a role we store
    const p = await wd(rows, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(p.meta.seen_ids.includes('R3') && p.meta.details_skipped === 60 && p.meta.known_too_old === 0, 'A10: R3 is stored: it is seen and skipped as a known role (the memory is asked only about roles we do not store)')
    // a stored role that has aged out of the window is the existing "known too old" path, not the memory
    const aged = knownWd([{ id: 'A1', age: 80 }, { id: 'N1', age: 1 }])
    const mem2 = createOldRoleCache()
    mem2.add('s', 'A1', Date.parse(isoAgo(80)), 'Role A1')
    const q = await wd([{ id: 'N1', age: 1 }, { id: 'A1', age: 80 }], { ctx: { knownJobs: aged, oldRoles: mem2.forSource('s') } })
    assert(q.meta.known_too_old === 1 && q.meta.details_old_skipped === 0 && q.calls.detail.length === 0, 'A10: a stored role that has aged out of the window is counted as known-too-old, as before, never as "from memory"')
  }
  {
    // A11. the view is missing, or answers nonsense: the pull is what it always was
    const rows = [...recent(60), ...old(400)]
    const known = knownWd(rows, r => !r.id.startsWith('O'))
    const bads = [undefined, null, {}, { get: 'x' }, { get: () => undefined }, { get: () => null }, { get: () => ({}) }, { get: () => ({ ms: NaN, title: 'x' }) }, { get: () => ({ ms: 'abc', title: 'x' }) }, { get: () => ({ ms: Infinity, title: 'x' }) }, { get: () => ({ ms: null, title: 'x' }) }, { get: () => { throw new Error('the memory broke') }, add: () => { throw new Error('the memory broke') } }]
    let allSame = true
    for (const oldRoles of bads) {
      const p = await wd(rows, { ctx: { knownJobs: known, oldRoles } })
      if (p.calls.detail.length !== 24 || p.meta.details_old_skipped !== 0 || !p.meta.complete) allSame = false
    }
    assert(allSame, `A11: ${bads.length} kinds of missing or broken view (undefined, null, {}, get that is not a function, hits without a usable date, a memory that throws, ...): every pull makes its 24 calls and none fails (a memory that throws is treated as no memory)`)
    const readOnly = { get: () => undefined } // a view that cannot be written to
    const p = await wd(rows, { ctx: { knownJobs: known, oldRoles: readOnly } })
    assert(p.calls.detail.length === 24 && p.meta.complete === true, 'A11: a view without add() works too (nothing is remembered)')
  }
  {
    // A12. a role that appears on two pages (it moved down while we paged) is handled once: fetched once, and counted once when it is remembered
    const rows = [...recent(19), { id: 'X1', age: 70 }, { id: 'X1', age: 70 }, { id: 'T1', age: 71 }] // page 1 ends with X1, page 2 starts with X1 again
    const known = knownWd(rows, r => r.id.startsWith('R'))
    const mem = createOldRoleCache()
    const a = await wd(rows, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(a.calls.detail.slice().sort().join() === 'T1,X1' && mem.size === 2, 'A12: pull 1: X1 and T1 are fetched once each (X1\'s second appearance is skipped) and both are remembered')
    const p = await wd(rows, { ctx: { knownJobs: known, oldRoles: mem.forSource('s') } })
    assert(p.calls.detail.length === 0 && p.meta.details_old_skipped === 2 && p.meta.old_from_memory === 2 && p.jobs.length === 0, 'A12: pull 2: X1 is counted once (not twice) and T1 once: 2 calls saved')
  }

  // ================================================================ B. the service
  console.log('\n--- B. the service: pull after pull ---')
  const REAL = Date.now() // service-level scenarios use the real clock (the service stamps `new Date()`); ages are relative to it
  const svcRows = rows => rows.map(r => ({ ...r, now: REAL }))
  const JOBS = 'ingested_company_jobs'
  const stored = (db, source) => db.collection(JOBS).docs.filter(d => !source || d.source === source)
  const byId = (db, source) => new Map(stored(db, source).map(d => [d.source_job_id, d]))
  const makeSvc = (db, extra = {}) => createCompanySourceService({ getDb: async () => db, log: () => {}, ...extra })
  const tick = () => new Promise(r => setTimeout(r, 4)) // so that two pulls never share a millisecond
  /** one pull of one company, with the detail calls it cost */
  async function pull(svc, company, fake) {
    const before = fake.calls.detail.length
    const r = await svc.ingestOne(company)
    await tick()
    return { r, calls: fake.calls.detail.length - before }
  }
  const board = svcRows([...recent(40), ...old(300)]) // 40 roles in the window, then 300 older ones: the boundary page holds 20 of them

  {
    // B1. the hourly pull of one board
    const db = new FakeDb(); const svc = makeSvc(db)
    const f = fakeWorkday(board); global.fetch = f.handler
    const p1 = await pull(svc, wdCompany, f)
    assert(p1.r.ok && p1.calls === 64 && p1.r.details_fetched === 60 && p1.r.job_count === 40 && stored(db, wdSource).length === 40 && p1.r.jobs_skipped_too_old === 20 && p1.r.jobs_on_board === 60, 'B1: pull 1: 40 new roles + the 20 old roles of the boundary page are fetched, the 4 spot checks add 4 calls (64); 40 roles are stored, 20 dropped as too old')
    assert(p1.r.details_old_skipped === undefined, 'B1: pull 1 saved nothing (the field is absent, as for every pull before this release)')
    const seen1 = new Map([...byId(db, wdSource)].map(([k, d]) => [k, d.last_seen_at]))
    const p2 = await pull(svc, wdCompany, f)
    assert(p2.calls === 0 && p2.r.details_fetched === 0 && p2.r.details_skipped === 40 && p2.r.details_old_skipped === 24, 'B1: pull 2 makes NO detail call: the 40 stored roles are known, the 24 old roles (20 boundary + 4 spot checks) are remembered')
    assert(p2.r.jobs_on_board === p1.r.jobs_on_board && p2.r.jobs_skipped_too_old === p1.r.jobs_skipped_too_old && p2.r.listings === p1.r.listings && p2.r.list_pages === p1.r.list_pages && p2.r.stopped_early === true && !p2.r.partial, 'B1: the board is still 60 roles and the too-old figure still 20 (they were listed, they are just not fetched): the pull is complete and stops at the same line after the same pages')
    assert(p2.r.job_count === 40 && p2.r.jobs_rewritten === 0 && p2.r.jobs_closed === 0 && p2.r.closure_skipped === undefined, 'B1: the 40 stored roles are still seen, nothing is rewritten, nothing closes, and no closure check holds the pull back')
    const after2 = byId(db, wdSource)
    assert([...after2].length === 40 && [...after2].every(([k, d]) => d.last_seen_at > seen1.get(k) && d.status === 'active'), 'B1: all 40 stored roles are refreshed (last_seen_at moved) and active')
    const p3 = await pull(svc, wdCompany, f)
    assert(p3.calls === 0 && p3.r.details_old_skipped === 24 && p3.r.jobs_on_board === 60 && p3.r.closure_skipped === undefined, 'B1: pull 3 is the same: 0 calls')
  }
  {
    // B2. a deploy restarts the process: the memory is empty again, so the next pull pays once, then it is free again
    const db = new FakeDb(); const f = fakeWorkday(board); global.fetch = f.handler
    const a = makeSvc(db)
    await pull(a, wdCompany, f); await pull(a, wdCompany, f)
    const b = makeSvc(db) // a new process on the same database
    const r1 = await pull(b, wdCompany, f)
    assert(r1.calls === 24 && r1.r.details_fetched === 20 && r1.r.details_old_skipped === undefined && r1.r.jobs_on_board === 60 && r1.r.jobs_skipped_too_old === 20, 'B2: the first pull after a restart pays for the 24 old roles once (the 40 stored ones are known) and the board is still 60')
    const r2 = await pull(b, wdCompany, f)
    assert(r2.calls === 0 && r2.r.details_old_skipped === 24, 'B2: and the next one is free again')
  }
  {
    // B3. the way back without a deploy: COMPANY_SOURCE_OLD_ROLE_MEMORY=off
    const db = new FakeDb(); const f = fakeWorkday(board); global.fetch = f.handler
    setEnv('COMPANY_SOURCE_OLD_ROLE_MEMORY', 'off')
    const svc = makeSvc(db)
    const o1 = await pull(svc, wdCompany, f)
    const o2 = await pull(svc, wdCompany, f)
    assert(o1.calls === 64 && o2.calls === 24 && o2.r.details_old_skipped === undefined && o2.r.jobs_on_board === 60, 'B3: switched off from the start: every pull pays its 24 calls, exactly as before this release, and the board is 60')
    setEnv('COMPANY_SOURCE_OLD_ROLE_MEMORY', undefined)
    const o3 = await pull(svc, wdCompany, f)
    assert(o3.calls === 24 && o3.r.details_old_skipped === undefined, 'B3: switched on again: while it was off nothing was remembered, so this pull pays once more...')
    const o4 = await pull(svc, wdCompany, f)
    assert(o4.calls === 0 && o4.r.details_old_skipped === 24, 'B3: ...and the next one is free')
    setEnv('COMPANY_SOURCE_OLD_ROLE_MEMORY', 'off')
    const o5 = await pull(svc, wdCompany, f)
    assert(o5.calls === 24 && o5.r.details_old_skipped === undefined && o5.r.jobs_on_board === 60, 'B3: switched off while the memory is full: the very next pull ignores it (the switch is read at every company) and pays')
    setEnv('COMPANY_SOURCE_OLD_ROLE_MEMORY', undefined)
    const o6 = await pull(svc, wdCompany, f)
    assert(o6.calls === 0 && o6.r.details_old_skipped === 24, 'B3: and back on, the memory is still there')
  }
  {
    // B4. the memory belongs to ONE company
    const db = new FakeDb(); const svc = makeSvc(db)
    const f = fakeWorkday(svcRows([{ id: 'N1', age: 1 }, { id: 'same', age: 70 }])); global.fetch = f.handler
    await pull(svc, wdCompany, f)
    const again = await pull(svc, wdCompany, f)
    assert(again.calls === 0 && again.r.details_old_skipped === 1, 'B4: "same" is old at FakeWd: remembered, no call')
    const g = fakeWorkday(svcRows([{ id: 'N1', age: 1 }, { id: 'same', age: 5 }])); global.fetch = g.handler // at OtherWd the same id is a different, young role
    const other = await pull(svc, otherCompany, g)
    assert(g.calls.detail.slice().sort().join() === 'N1,same' && other.r.job_count === 2 && other.r.details_old_skipped === undefined, 'B4: at OtherWd the same id is another role: it is fetched and stored')
  }
  {
    // B5. an employer re-posts an old role: it is fetched again, stored, and from then on it is an ordinary stored role
    const db = new FakeDb(); const svc = makeSvc(db)
    let f = fakeWorkday(svcRows([{ id: 'N1', age: 1 }, { id: 'X1', age: 70 }])); global.fetch = f.handler
    const a = await pull(svc, wdCompany, f)
    assert(a.r.job_count === 1 && a.r.jobs_skipped_too_old === 1 && [...byId(db, wdSource).keys()].join() === 'N1', 'B5: pull 1: X1 is 70 days old: dropped (and remembered); N1 is stored')
    const b = await pull(svc, wdCompany, f)
    assert(b.calls === 0 && b.r.details_old_skipped === 1, 'B5: pull 2: no call for X1')
    f = fakeWorkday(svcRows([{ id: 'N1', age: 1 }, { id: 'X1', age: 0 }])); global.fetch = f.handler // re-posted today
    const c = await pull(svc, wdCompany, f)
    assert(f.calls.detail.join() === 'X1' && c.r.job_count === 2 && [...byId(db, wdSource).keys()].sort().join() === 'N1,X1' && c.r.details_old_skipped === undefined, 'B5: pull 3: X1 is listed as "Posted Today": it is fetched again and STORED')
    const d = await pull(svc, wdCompany, f)
    assert(d.calls === 0 && d.r.details_skipped === 2 && d.r.job_count === 2, 'B5: pull 4: X1 is an ordinary stored role now: known, no call')
  }
  {
    // B6. a week from the LAST look-up (the memory's clock is injected)
    const db = new FakeDb(); const clock = { t: 1_000_000 }
    const svc = makeSvc(db, { oldRoleOptions: { now: () => clock.t } })
    const f = fakeWorkday(board); global.fetch = f.handler
    const D = 24 * 3600 * 1000
    const day0 = await pull(svc, wdCompany, f)
    const hour1 = await pull(svc, wdCompany, f)
    assert(day0.calls === 64 && hour1.calls === 0, 'B6: day 0: the first pull pays, the next one is free')
    clock.t += 6 * D
    const day6 = await pull(svc, wdCompany, f)
    clock.t += 6 * D
    const day12 = await pull(svc, wdCompany, f)
    assert(day6.calls === 0 && day12.calls === 0 && day12.r.details_old_skipped === 24, 'B6: day 6 and day 12 (6 days after the previous look-up each time) are still free: a role the list keeps showing stays remembered')
    clock.t += 8 * D
    const day20 = await pull(svc, wdCompany, f)
    assert(day20.calls === 24 && day20.r.details_old_skipped === undefined && day20.r.jobs_on_board === 60, 'B6: after 8 days without a look-up the memory has run out: the pull pays its 24 calls once more')
    const day20b = await pull(svc, wdCompany, f)
    assert(day20b.calls === 0, 'B6: and the next one is free again')
  }
  {
    // B7. a wider window needs no flush
    const db = new FakeDb(); const svc = makeSvc(db)
    const f = fakeWorkday(board); global.fetch = f.handler
    await pull(svc, wdCompany, f)
    const w2 = await pull(svc, wdCompany, f)
    assert(w2.calls === 0 && stored(db, wdSource).length === 40, 'B7: window 60 days: the second pull is free, 40 roles stored')
    setEnv('JOB_MAX_AGE_DAYS', 100)
    const w3 = await pull(svc, wdCompany, f)
    const inWindow = board.filter(r => r.age < 100).length
    assert(stored(db, wdSource).length === inWindow && inWindow === 70 && w3.r.job_count === 70 && w3.calls > 0, 'B7: JOB_MAX_AGE_DAYS raised to 100: the roles of 70 to 99 days that were remembered as too old are fetched and STORED (70 roles in all) without any flush')
    const w4 = await pull(svc, wdCompany, f)
    assert(w4.calls === 0 && w4.r.details_skipped === 70 && w4.r.details_old_skipped > 0, 'B7: and the next pull is free again (the roles beyond 100 days are remembered now)')
    setEnv('JOB_MAX_AGE_DAYS', undefined)
  }
  {
    // B8. a full memory only costs calls: a cap of 5 roles for a board with 24 old ones
    const db = new FakeDb(); const svc = makeSvc(db, { oldRoleOptions: { max: 5 } })
    const f = fakeWorkday(board); global.fetch = f.handler
    await pull(svc, wdCompany, f)
    const p2 = await pull(svc, wdCompany, f)
    assert(p2.r.details_old_skipped <= 5 && p2.calls >= 19 && p2.r.jobs_on_board === 60 && p2.r.jobs_skipped_too_old === 20 && p2.r.job_count === 40 && !p2.r.partial, 'B8: with room for 5 roles at most, the next pull saves at most 5 calls and pays for the rest; its result is the same (board 60, 40 stored, complete)')
  }

  console.log('\n--- B (closure). a role that leaves the list still closes on schedule, and no sharp drop is invented ---')
  {
    // B9. a board where the old roles outnumber the stored ones, in an order that cannot be trusted (Cisco, Adobe): 30 roles in the window, 100 old ones among them.
    // The closure rule skips a pull whose board is less than half of the last complete pull's ("sharp drop"). Before the memory the 100 old roles were fetched
    // (and counted on the board) every pull; with it they must still count, or the board would fall from 130 to 30 and the next pull would close nothing.
    const mixed = Array.from({ length: 130 }, (_, i) => (i % 13 < 10 ? { id: `O${i}`, age: 70 + i } : { id: `N${i}`, age: i % 25 }))
    const db = new FakeDb(); const svc = makeSvc(db)
    let f = fakeWorkday(svcRows(mixed)); global.fetch = f.handler
    const p1 = await pull(svc, wdCompany, f)
    assert(p1.r.job_count === 30 && p1.r.details_fetched === 130 && p1.r.jobs_on_board === 130 && p1.r.jobs_skipped_too_old === 100 && p1.r.closure_skipped === 'first_successful_pull' && !p1.r.stopped_early, 'B9: pull 1: 130 listed, all fetched, 30 stored, 100 dropped as too old; the list is read to its end (the order is not trusted)')
    const p2 = await pull(svc, wdCompany, f)
    assert(p2.calls === 0 && p2.r.details_old_skipped === 100 && p2.r.jobs_on_board === 130 && p2.r.jobs_skipped_too_old === 100 && p2.r.closure_skipped === undefined, 'B9: pull 2: 0 calls; the board is still 130 (not 30), so the closure rule does not call it a sharp drop')
    const goneId = 'N10'
    assert(byId(db, wdSource).get(goneId)?.status === 'active', 'B9: setup: N10 is stored and active')
    f = fakeWorkday(svcRows(mixed.filter(r => r.id !== goneId))); global.fetch = f.handler // the employer takes N10 down
    const p3 = await pull(svc, wdCompany, f)
    assert(p3.r.jobs_closed === 0 && p3.r.closure_skipped === undefined && p3.r.jobs_on_board === 129 && p3.calls === 0, 'B9: pull 3 (N10 gone from the list): nothing closes yet (one pull without it), the board is 129, no call')
    const p4 = await pull(svc, wdCompany, f)
    assert(p4.r.jobs_closed === 1 && p4.r.closure_skipped === undefined && byId(db, wdSource).get(goneId).status === 'stale', 'B9: pull 4 (N10 gone for the second complete pull in a row): it closes, exactly one role, and the pull was not held back')
    assert([...byId(db, wdSource)].filter(([k, d]) => k !== goneId && d.status !== 'active').length === 0, 'B9: every other stored role is still active')
    const p5 = await pull(svc, wdCompany, f)
    assert(p5.r.jobs_closed === 0 && p5.calls === 0 && p5.r.details_old_skipped === 100, 'B9: pull 5: nothing more closes; still 0 calls')
  }
  {
    // B10. an INCOMPLETE pull still closes nothing, with or without the memory
    const mixed = Array.from({ length: 130 }, (_, i) => (i % 13 < 10 ? { id: `O${i}`, age: 70 + i } : { id: `N${i}`, age: i % 25 }))
    const db = new FakeDb(); const svc = makeSvc(db)
    const f = fakeWorkday(svcRows(mixed)); global.fetch = f.handler
    await pull(svc, wdCompany, f); await pull(svc, wdCompany, f)
    const g = fakeWorkday(svcRows(mixed.filter(r => r.id !== 'N10')), { failListAt: 60 }); global.fetch = g.handler // the list breaks halfway
    const bad = await pull(svc, wdCompany, g)
    assert(bad.r.ok && bad.r.partial === 'list_error' && bad.r.jobs_closed === 0 && bad.r.closure_skipped === 'incomplete_pull' && byId(db, wdSource).get('N10').status === 'active', 'B10: a pull whose list breaks halfway is partial, closes nothing, and the roles it did not reach stay active')
  }

  // ================================================================ C. a whole run
  console.log('\n--- C. a whole run on the real registry ---')
  {
    // every Workday tenant answers with 10 roles in the window and 60 older ones; everyone else is an empty board
    const router = async (url, opts = {}) => {
      const u = String(url)
      const host = new URL(u).hostname
      if (host.endsWith('myworkdayjobs.com')) {
        const tenant = host.split('.')[0]
        return fakeWorkday(svcRows([...recent(10, { prefix: `${tenant}-n` }), ...old(60, { prefix: `${tenant}-o` })])).handler(u, opts)
      }
      return { ok: true, status: 200, json: async () => ({ jobs: [], content: [], jobPostings: [], total: 0 }) }
    }
    global.fetch = router
    const db = new FakeDb(); const logs = []
    const svc = makeSvc(db, { log: l => logs.push(l) })
    const workdayCompanies = svc.listRegistry().filter(c => c.enabled && c.ingestion_adapter === 'workday').length
    assert(workdayCompanies >= 40, `C0: the registry holds ${workdayCompanies} Workday boards (the run below is as wide as production)`)
    const run1 = await svc.ingestAll()
    assert(run1.paging.details_old_skipped === 0 && run1.paging.details_fetched >= workdayCompanies * 10, `C1: run 1: nothing is remembered yet (details_old_skipped 0); ${run1.paging.details_fetched} detail calls`)
    const run2 = await svc.ingestAll()
    const sumOld = run2.companies.reduce((n, c) => n + (c.details_old_skipped || 0), 0)
    assert(run2.paging.details_fetched === 0 && run2.paging.details_old_skipped === sumOld && sumOld > 0, `C2: run 2 (the hourly pull one hour later): ${run2.paging.details_old_skipped} detail calls saved, ${run2.paging.details_fetched} paid; the paging block is the sum of the companies`)
    assert(run2.roles.jobs_on_board === run1.roles.jobs_on_board && run2.roles.jobs_skipped_too_old === run1.roles.jobs_skipped_too_old && run2.roles.jobs_closed === 0, 'C2: the run\'s totals (board size, too-old figure) are the same as in run 1, and nothing closed')
    assert(run2.paging.partial === run1.paging.partial && run2.paging.complete === run1.paging.complete, 'C2: the number of complete and partial companies is the same')
    assert(logs.some(l => l.includes('ingestion paging') && l.includes(`"details_old_skipped":${run2.paging.details_old_skipped}`)), 'C3: the paging log line carries details_old_skipped (the figure to watch after the release)')
    const summary = summarizeRun(run2)
    assert(summary.paging.details_old_skipped === run2.paging.details_old_skipped && summary.paging.details_fetched === 0, 'C4: the pull schedule\'s summary keeps it')
    const summary1 = summarizeRun(run1)
    assert(summary1.paging.details_old_skipped === 0, 'C4: ...as 0 for the first run')
    assert(JSON.stringify(summarizeRun(run2)).length < 900, 'C4: the summary stays tiny')
  }
} finally {
  global.fetch = originalFetch
  setEnv('COMPANY_SOURCE_OLD_ROLE_MEMORY', savedSwitch)
  setEnv('JOB_MAX_AGE_DAYS', savedAge)
}

console.log(`\n${passed} passed, ${failures} failed`)
process.exit(failures ? 1 : 0)
