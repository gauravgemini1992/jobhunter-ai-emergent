// The plan rule for job search (services/gating/job-search-guard.js): what counts as ONE search, when it is taken, when it is given back.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/gating-job-search.test.mjs
//
// A person would call a "search" a new query: a new job title, place, country or scope. Scrolling to page 2, narrowing or re-sorting,
// and asking the very same thing again within half an hour are the same search read further. The "refresh" button asks the job boards again
// and counts. A search is taken before the job boards are called (atomically, so two tabs cannot both take the last one) and handed back
// when they fail, so a failed search costs nobody a use. Nothing at all happens for a plan that has not had the plan update (inert).
import { suite, dbSetup, uid } from './_helpers.mjs'
import { gatingKit } from './_gating-kit.mjs'

const t = suite('gating-job-search')
const db = await dbSetup()
const { SEED_PLANS } = await import('@/services/entitlements/plan.registry')
const { jobSearchGuard, searchSignature, isCountableSearch, SEARCH_DEDUPE_MS, JOB_SEARCH_FEATURE } = await import('@/services/gating/job-search-guard')
const { planGuard } = await import('@/services/gating/feature-gate')

const kit = await gatingKit(db)
const { DAY, personOn, openedAt, setFreeStamp, exhaust, snapshot, changed, storeAsProductionToday } = kit
const seen = () => db.collection('job_search_seen')
// How many searches the person has used so far, read the way the page would (an access check reports used / limit).
async function used(userId) { const d = await planGuard(userId, JOB_SEARCH_FEATURE, { mode: 'access' }); return d.used ?? 0 }
const Q = (q, extra = {}) => ({ q, location: 'Pune', country: 'in', scope: 'country', page: 1, ...extra })
// What the Jobs page asks when it first opens: no title, no place, no country, no scope (the route passes null for the last two).
const EMPTY = { q: '', location: '', country: null, scope: null, page: 1 }

// ============================================================================================ the pure parts

await t.test('one search = one signature: case, spacing and the default scope do not make a new search; a different query, place, country or scope does', () => {
  const base = searchSignature({ q: 'React Developer', location: 'Pune', country: 'in', scope: 'country' })
  t.eq(searchSignature({ q: '  react   developer ', location: 'PUNE', country: 'IN' }), base, 'the same search written differently')
  t.eq(/^[0-9a-f]{24}$/.test(base), true, 'a short hash: no query text is stored')
  for (const other of [{ q: 'react engineer' }, { location: 'Mumbai' }, { country: 'us' }, { scope: 'global' }]) {
    t.ok(searchSignature({ q: 'React Developer', location: 'Pune', country: 'in', scope: 'country', ...other }) !== base, `a different ${Object.keys(other)[0]}`)
  }
})

await t.test('which requests are worth a use: a new search and the refresh button, never paging or the empty search a page makes when it opens', () => {
  t.eq(isCountableSearch({}), false, 'the page opened: no title, no place')
  t.eq(isCountableSearch({ q: '   ' }), false)
  t.eq(isCountableSearch({ q: 'designer' }), true)
  t.eq(isCountableSearch({ location: 'Delhi' }), true)
  t.eq(isCountableSearch({ q: 'designer', page: 2 }), false, 'page 2 is the same search read further')
  t.eq(isCountableSearch({ q: 'designer', page: '3' }), false)
  t.eq(isCountableSearch({ q: 'designer', page: 1, refresh: true }), true)
  t.eq(isCountableSearch({ q: 'designer', page: 4, refresh: true }), true, 'refresh asks the job boards again, whichever page')
  t.eq(SEARCH_DEDUPE_MS, 30 * 60 * 1000)
})

// ============================================================================================ inert before the plan update

await t.test('INERT: before the plan update a search is never refused, counted or remembered -- for every plan, even with every allowance used up', async () => {
  await storeAsProductionToday(3)
  for (const plan of SEED_PLANS.map((p) => p.code)) {
    const u = await personOn(plan, { label: `inert_${plan}` })
    await exhaust(u)
    const before = await snapshot()
    for (const params of [Q('react developer'), Q('react developer'), Q('data analyst', { page: 2 }), EMPTY, Q('designer', { refresh: true })]) {
      const g = await jobSearchGuard(u, params)
      t.eq([g.ok, g.counted], [true, false], `${plan}: ${JSON.stringify(params)}`)
      t.eq(await g.settle(false), { ok: true, counted: false })
      t.eq(await g.settle(true), { ok: true, counted: false })
    }
    t.eq(changed(before, await snapshot()), [], `${plan}: collections written`)
  }
})

// ============================================================================================ after the plan update
await kit.applyPlanUpdate()

await t.test('Free: five new searches are counted, repeating one is not, the sixth new one is refused before any job board is called', async () => {
  const u = await personOn('free', { label: 'free5' })
  const queries = ['react developer', 'data analyst', 'product designer', 'qa engineer', 'devops engineer']
  for (const [i, q] of queries.entries()) {
    const g = await jobSearchGuard(u, Q(q))
    t.eq([g.ok, g.counted], [true, true], `search ${i + 1}`)
    await g.settle(true)
    t.eq(await used(u), i + 1)
  }
  const again = await jobSearchGuard(u, Q('React  Developer')) // the first one, written differently
  t.eq([again.ok, again.counted], [true, false], 'the same search again is free')
  t.eq(await used(u), 5)
  const sixth = await jobSearchGuard(u, Q('security engineer'))
  t.eq([sixth.ok, sixth.decision.code, sixth.decision.status, sixth.decision.limit, sixth.decision.used], [false, 'QUOTA_EXCEEDED', 402, 5, 5])
  t.ok(typeof sixth.decision.message === 'string' && sixth.decision.message.length > 20, 'a plain sentence for the page')
  t.eq(await used(u), 5, 'a refused search takes nothing')
  t.eq(await seen().countDocuments({ userId: u }), 5, 'and leaves no claim behind (asking later, with allowance, must count)')
})

await t.test('Free, allowance used up: what the person already searched stays readable -- the same query, page 2, the empty first search -- only a NEW query is refused', async () => {
  const u = await personOn('free', { label: 'free_scroll' })
  for (const q of ['one', 'two', 'three', 'four', 'five']) await (await jobSearchGuard(u, Q(q))).settle(true)
  t.eq(await used(u), 5)
  for (const params of [Q('one'), Q('three', { page: 2 }), Q('five', { page: 3 }), { page: 1 }, EMPTY]) {
    const g = await jobSearchGuard(u, params)
    t.eq([g.ok, g.counted], [true, false], JSON.stringify(params))
  }
  t.eq((await jobSearchGuard(u, Q('six'))).ok, false)
  // the refresh button asks the job boards again: that is a search, and there is none left
  t.eq((await jobSearchGuard(u, Q('one', { refresh: true }))).ok, false)
})

await t.test('paging and narrowing never count: page 2, 3, 4 of a counted search, and a page-2 request for a query nobody searched, take nothing', async () => {
  const u = await personOn('basic_monthly', { label: 'paging' })
  const first = await jobSearchGuard(u, Q('sales manager'))
  t.eq(first.counted, true)
  await first.settle(true)
  for (const page of [2, 3, 4]) t.eq((await jobSearchGuard(u, Q('sales manager', { page }))).counted, false, `page ${page}`)
  t.eq((await jobSearchGuard(u, Q('never searched', { page: 2 }))).counted, false)
  t.eq(await used(u), 1)
})

await t.test('the refresh button counts, once per press', async () => {
  const u = await personOn('basic_monthly', { label: 'refresh' })
  await (await jobSearchGuard(u, Q('accountant'))).settle(true)
  const r1 = await jobSearchGuard(u, Q('accountant', { refresh: true }))
  const r2 = await jobSearchGuard(u, Q('accountant', { refresh: true }))
  t.eq([r1.counted, r2.counted], [true, true])
  t.eq(await used(u), 3)
})

await t.test('a failed search costs nothing: settle(false) gives the use back and forgets the claim, so the retry counts once, not never and not twice', async () => {
  const u = await personOn('free', { label: 'fail' })
  const g = await jobSearchGuard(u, Q('nurse'))
  t.eq([g.counted, await used(u)], [true, 1])
  t.eq(await g.settle(false), { ok: true, counted: false })
  t.eq(await used(u), 0, 'handed back')
  t.eq(await seen().countDocuments({ userId: u }), 0, 'claim forgotten')
  const retry = await jobSearchGuard(u, Q('nurse'))
  t.eq([retry.counted, await used(u)], [true, 1], 'the retry is the one that counts')
  await retry.settle(true)
  t.eq(await used(u), 1)
  await g.settle(false) // a late, repeated hand-back must not give back the retry's use
  t.eq(await used(u), 1, 'handing the same use back twice takes nothing more off')
})

await t.test('after half an hour the same query is a new search (the job boards are asked again); inside it, it is not', async () => {
  const u = await personOn('basic_monthly', { label: 'window30' })
  const p = Q('electrician')
  await (await jobSearchGuard(u, p)).settle(true)
  t.eq((await jobSearchGuard(u, p)).counted, false, 'inside the window')
  await seen().updateOne({ _id: `${u}|${searchSignature(p)}` }, { $set: { at: new Date(Date.now() - SEARCH_DEDUPE_MS - 60e3) } })
  const later = await jobSearchGuard(u, p)
  t.eq(later.counted, true, 'the claim had lapsed')
  await later.settle(true)
  t.eq(await used(u), 2)
})

await t.test('two tabs at the same moment: the same new query is paid for once; two different queries with one use left let exactly one through', async () => {
  const a = await personOn('free', { label: 'race_same' })
  const same = await Promise.all([jobSearchGuard(a, Q('welder')), jobSearchGuard(a, Q('welder'))])
  t.eq(same.map((g) => g.ok), [true, true])
  t.eq(same.filter((g) => g.counted).length, 1, 'only one of the two pays')
  t.eq(await used(a), 1)

  const b = await personOn('free', { label: 'race_last' })
  for (const q of ['one', 'two', 'three', 'four']) await (await jobSearchGuard(b, Q(q))).settle(true)
  t.eq(await used(b), 4)
  const last = await Promise.all([jobSearchGuard(b, Q('five-a')), jobSearchGuard(b, Q('five-b'))])
  t.eq(last.filter((g) => g.ok).length, 1, 'one use left, one search through')
  t.eq(last.filter((g) => !g.ok).map((g) => g.decision.code), ['QUOTA_EXCEEDED'])
  t.eq(await used(b), 5, 'never above the limit')
})

await t.test('people are counted apart: the same query by two people is two searches', async () => {
  const a = await personOn('basic_monthly', { label: 'apart_a' })
  const b = await personOn('basic_monthly', { label: 'apart_b' })
  t.eq([(await jobSearchGuard(a, Q('chef'))).counted, (await jobSearchGuard(b, Q('chef'))).counted], [true, true])
})

await t.test('Trial Pass: twenty searches, the twenty-first is refused', async () => {
  const u = await personOn('trial_pass', { label: 'trial20' })
  for (let i = 1; i <= 20; i++) {
    const g = await jobSearchGuard(u, Q(`query ${i}`))
    t.eq([g.ok, g.counted], [true, true], `search ${i}`)
    await g.settle(true)
  }
  const g = await jobSearchGuard(u, Q('query 21'))
  t.eq([g.ok, g.decision.code, g.decision.limit], [false, 'QUOTA_EXCEEDED', 20])
})

await t.test('Basic has 200 and Premium has no limit: thirty searches never refuse a Premium person, and the count still moves', async () => {
  const basic = await personOn('basic_monthly', { label: 'basic200' })
  const d = await planGuard(basic, JOB_SEARCH_FEATURE, { mode: 'access' })
  t.eq([d.ok, d.limit], [true, 200])
  const prem = await personOn('premium_monthly', { label: 'prem' })
  for (let i = 0; i < 30; i++) {
    const g = await jobSearchGuard(prem, Q(`role ${i}`))
    t.eq(g.ok, true, `search ${i + 1}`)
    await g.settle(true)
  }
  const dp = await planGuard(prem, JOB_SEARCH_FEATURE, { mode: 'access' })
  t.eq([dp.ok, dp.unlimited], [true, true])
})

await t.test('Free after its two days: job search is closed (FREE_WINDOW_ENDED), paging too, and nothing is written', async () => {
  const u = uid('free_over')
  await setFreeStamp(Date.now() - 5 * DAY)
  await openedAt(u, Date.now() - 400 * DAY)
  const before = await snapshot()
  for (const params of [Q('anything'), Q('anything', { page: 2 }), { page: 1 }]) {
    const g = await jobSearchGuard(u, params)
    t.eq([g.ok, g.decision.code, g.decision.status], [false, 'FREE_WINDOW_ENDED', 402], JSON.stringify(params))
  }
  t.eq(changed(before, await snapshot()).filter((c) => c !== 'audit_logs'), [], 'a refusal at the door writes no claim and no count (only the audit row of the refusal)')
  await setFreeStamp(Date.now())
})

await t.done()
