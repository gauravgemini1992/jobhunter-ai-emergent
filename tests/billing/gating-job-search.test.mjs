// The plan rule for job search (services/gating/job-search-guard.js): what counts as ONE search, when it is taken, when it is given back.
//   node --import ./scripts/lib/register-at-alias.mjs tests/billing/gating-job-search.test.mjs
//
// A person would call a "search" a new query: a new job title, place, country or scope, on WHATEVER page it is first asked for. Reading
// further (page 2, 3) in a search that was already paid for, narrowing or re-sorting, and asking the very same thing again within half an
// hour are the same search. The "refresh" button asks the job boards again and counts. A search is taken from the allowance BEFORE the
// job boards are called (atomically, so two tabs cannot both take the last one), the claim "this person paid for this query" is written
// only AFTER that, and both are handed back when the job boards fail, so a failed search costs nobody a use. Nothing at all happens for
// a plan that has not had the plan update (inert).
//
// The two findings of the Release 18 review are pinned here: (1) page 2 of a NEW query must not be a way round "no searches left";
// (2) six identical NEW queries at the same moment with nothing left must all be refused (the old order, claim first and use second, let
// five of them ride on the one claim that was then refused).
import { suite, dbSetup, uid } from './_helpers.mjs'
import { gatingKit } from './_gating-kit.mjs'

const t = suite('gating-job-search')
const db = await dbSetup()
const { SEED_PLANS } = await import('@/services/entitlements/plan.registry')
const { jobSearchGuard, searchSignature, isCountableSearch, SEARCH_DEDUPE_MS, JOB_SEARCH_FEATURE } = await import('@/services/gating/job-search-guard')
const { planGuard, reserveFeature } = await import('@/services/gating/feature-gate')

const kit = await gatingKit(db)
const { DAY, personOn, openedAt, setFreeStamp, exhaust, snapshot, changed, storeAsProductionToday } = kit
const seen = () => db.collection('job_search_seen')
// How many searches the person has used so far, read the way the page would (an access check reports used / limit).
async function used(userId) { const d = await planGuard(userId, JOB_SEARCH_FEATURE, { mode: 'access' }); return d.used ?? 0 }
const Q = (q, extra = {}) => ({ q, location: 'Pune', country: 'in', scope: 'country', page: 1, ...extra })
// What the Jobs page asks when it first opens: no title, no place, no country, no scope (the route passes null for the last two).
const EMPTY = { q: '', location: '', country: null, scope: null, page: 1 }
// The person has used N more searches: taken through the same path a real search takes them (so they land in whichever counter their plan uses:
// the calendar month, or the two-day window of the Free plan).
async function spendSearches(userId, n) {
  for (let i = 0; i < n; i++) { const r = await reserveFeature(userId, JOB_SEARCH_FEATURE); if (!r.ok) throw new Error(`could not take use ${i + 1} for ${userId}: ${r.decision?.code}`) }
}
const burst = (n, u, make) => Promise.all(Array.from({ length: n }, (_, i) => jobSearchGuard(u, make(i))))
const outcome = (g) => (g.ok ? (g.counted ? 'paid' : 'free') : g.decision.code)

// ============================================================================================ the pure parts

await t.test('one search = one signature: case, spacing and the default scope do not make a new search; a different query, place, country or scope does', () => {
  const base = searchSignature({ q: 'React Developer', location: 'Pune', country: 'in', scope: 'country' })
  t.eq(searchSignature({ q: '  react   developer ', location: 'PUNE', country: 'IN' }), base, 'the same search written differently')
  t.eq(searchSignature({ q: 'React Developer', location: 'Pune', country: 'in', scope: 'country', page: 7, refresh: true }), base, 'the page and the refresh flag are not part of a search')
  t.eq(/^[0-9a-f]{24}$/.test(base), true, 'a short hash: no query text is stored')
  for (const other of [{ q: 'react engineer' }, { location: 'Mumbai' }, { country: 'us' }, { scope: 'global' }]) {
    t.ok(searchSignature({ q: 'React Developer', location: 'Pune', country: 'in', scope: 'country', ...other }) !== base, `a different ${Object.keys(other)[0]}`)
  }
})

await t.test('which requests are worth a use: any request with something to search for (on any page) and the refresh button; never the empty search a page makes when it opens', () => {
  t.eq(isCountableSearch({}), false, 'the page opened: no title, no place')
  t.eq(isCountableSearch({ q: '   ' }), false)
  t.eq(isCountableSearch({ page: 2 }), false, 'page 2 of nothing is still nothing')
  t.eq(isCountableSearch({ q: 'designer' }), true)
  t.eq(isCountableSearch({ location: 'Delhi' }), true)
  t.eq(isCountableSearch({ q: 'designer', page: 2 }), true, 'page 2 of a query is a search unless somebody already paid for the query (the claim decides, not the page number)')
  t.eq(isCountableSearch({ q: 'designer', page: '3' }), true)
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
    for (const params of [Q('react developer'), Q('react developer'), Q('data analyst', { page: 2 }), Q('data analyst', { page: 9 }), EMPTY, Q('designer', { refresh: true })]) {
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

await t.test('Free, allowance used up: what the person already searched stays readable (the same query, its page 2 and 3, the empty first search); only a NEW query is refused', async () => {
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
  t.eq(await used(u), 5)
})

// ---- Review finding 1: page 2 of a NEW query is not a way round "no searches left" ----------------------------------------------------

await t.test('REVIEW 1: nothing left + a NEW query asked for on page 2 (or 3, or 9) is refused, exactly like page 1; nothing is taken and nothing is left behind', async () => {
  for (const [plan, limit] of [['trial_pass', 20], ['free', 5]]) {
    const u = await personOn(plan, { label: `p2_${plan}` })
    await spendSearches(u, limit)
    t.eq(await used(u), limit, `${plan}: nothing left`)
    for (const page of [1, 2, 3, 9]) {
      const g = await jobSearchGuard(u, Q('a query nobody has searched', { page }))
      t.eq([g.ok, g.decision?.code, g.decision?.status], [false, 'QUOTA_EXCEEDED', 402], `${plan}: page ${page} of a new query`)
    }
    t.eq(await used(u), limit, `${plan}: a refusal takes nothing`)
    t.eq(await seen().countDocuments({ userId: u }), 0, `${plan}: and leaves no claim behind, so page 1 afterwards is still refused`)
    t.eq((await jobSearchGuard(u, Q('a query nobody has searched'))).ok, false, `${plan}: page 1 afterwards`)
  }
})

await t.test('REVIEW 1: page 2 of a query whose page 1 was paid for is free (page 3 too), even with nothing left; page 2 of a different query is not', async () => {
  const u = await personOn('free', { label: 'p2_free_after' })
  await (await jobSearchGuard(u, Q('data engineer'))).settle(true)
  await spendSearches(u, 4) // the person has used everything since (5 of 5)
  for (const page of [2, 3, 4, 1]) {
    const g = await jobSearchGuard(u, Q('Data  Engineer', { page }))
    t.eq([g.ok, g.counted], [true, false], `page ${page} of the paid query`)
  }
  t.eq((await jobSearchGuard(u, Q('data scientist', { page: 2 }))).ok, false, 'page 2 of ANOTHER query')
  t.eq(await used(u), 5)
})

await t.test('page 2 of a NEW query, with allowance left, is a new search: it takes one use, and then page 1 and page 3 of it are free', async () => {
  const u = await personOn('basic_monthly', { label: 'p2_new' })
  const first = await jobSearchGuard(u, Q('sales manager', { page: 2 }))
  t.eq([first.ok, first.counted], [true, true], 'whatever page it first arrives on')
  await first.settle(true)
  for (const page of [1, 3, 4]) t.eq((await jobSearchGuard(u, Q('sales manager', { page }))).counted, false, `page ${page} afterwards`)
  t.eq(await used(u), 1)
})

await t.test('paging and narrowing never count once the query is paid for: pages 2, 3, 4 of a counted search take nothing', async () => {
  const u = await personOn('basic_monthly', { label: 'paging' })
  const first = await jobSearchGuard(u, Q('sales manager'))
  t.eq(first.counted, true)
  await first.settle(true)
  for (const page of [2, 3, 4]) t.eq((await jobSearchGuard(u, Q('sales manager', { page }))).counted, false, `page ${page}`)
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

await t.test('after half an hour the same query is a new search (the job boards are asked again); inside it, it is not -- on any page', async () => {
  const u = await personOn('basic_monthly', { label: 'window30' })
  const p = Q('electrician')
  await (await jobSearchGuard(u, p)).settle(true)
  t.eq((await jobSearchGuard(u, p)).counted, false, 'inside the window')
  t.eq((await jobSearchGuard(u, { ...p, page: 2 })).counted, false, 'page 2 inside the window')
  await seen().updateOne({ _id: `${u}|${searchSignature(p)}` }, { $set: { at: new Date(Date.now() - SEARCH_DEDUPE_MS - 60e3) } })
  const later = await jobSearchGuard(u, p)
  t.eq(later.counted, true, 'the claim had lapsed')
  await later.settle(true)
  t.eq(await used(u), 2)
  // and a lapsed claim does not make page 2 free for someone with nothing left
  const z = await personOn('free', { label: 'window30_zero' })
  await (await jobSearchGuard(z, p)).settle(true)
  await spendSearches(z, 4) // 5 of 5
  await seen().updateOne({ _id: `${z}|${searchSignature(p)}` }, { $set: { at: new Date(Date.now() - SEARCH_DEDUPE_MS - 60e3) } })
  t.eq((await jobSearchGuard(z, { ...p, page: 2 })).ok, false, 'the claim is older than 30 minutes: page 2 is a new search and there is none left')
})

// ---- Review finding 2: identical or different requests at the same moment -----------------------------------------------------------

await t.test('REVIEW 2: nothing left + six IDENTICAL new queries at the same moment: all six are refused, nothing is taken, no claim is left', async () => {
  for (const [plan, limit] of [['free', 5], ['trial_pass', 20]]) {
    const u = await personOn(plan, { label: `par0_${plan}` })
    await spendSearches(u, limit)
    const gs = await burst(6, u, () => Q('platform engineer'))
    t.eq(gs.map(outcome), Array(6).fill('QUOTA_EXCEEDED'), `${plan}: every one refused (the old order let five of them ride on one claim)`)
    t.eq(await used(u), limit, `${plan}: nothing taken`)
    t.eq(await seen().countDocuments({ userId: u }), 0, `${plan}: no claim left behind`)
    // the same with the page numbers mixed: a burst of page 1, 2 and 3 of one new query
    const mixed = await burst(6, u, (i) => Q('platform engineer', { page: (i % 3) + 1 }))
    t.eq(mixed.map(outcome), Array(6).fill('QUOTA_EXCEEDED'), `${plan}: mixed pages`)
    t.eq(await seen().countDocuments({ userId: u }), 0, `${plan}: still nothing left behind`)
  }
})

await t.test('REVIEW 2: exactly one use left + six IDENTICAL new queries at the same moment: exactly one use is taken and all six are served', async () => {
  for (let round = 0; round < 3; round++) { // repeated: this is a race, it must hold every time
    const u = await personOn('free', { label: `par1_${round}` })
    await spendSearches(u, 4)
    const gs = await burst(6, u, () => Q('site reliability engineer'))
    t.eq(gs.every((g) => g.ok), true, `round ${round}: all six served (${gs.map(outcome).join(',')})`)
    t.eq(gs.filter((g) => g.counted).length, 1, `round ${round}: one of them paid`)
    t.eq(await used(u), 5, `round ${round}: exactly one use taken`)
    t.eq(await seen().countDocuments({ userId: u }), 1, `round ${round}: one claim`)
  }
})

await t.test('REVIEW 2: exactly one use left + six DIFFERENT new queries at the same moment: exactly one is served, five are refused', async () => {
  const u = await personOn('free', { label: 'par_diff' })
  await spendSearches(u, 4)
  const gs = await burst(6, u, (i) => Q(`different query ${i}`))
  const o = gs.map(outcome)
  t.eq(o.filter((x) => x === 'paid').length, 1, `one served (${o.join(',')})`)
  t.eq(o.filter((x) => x === 'QUOTA_EXCEEDED').length, 5, 'five refused')
  t.eq(await used(u), 5, 'never above the limit')
  t.eq(await seen().countDocuments({ userId: u }), 1, 'only the paid one left a claim')
})

await t.test('plenty left + six IDENTICAL new queries at the same moment: all served, one use taken (the five that lose the claim give their own use back)', async () => {
  const u = await personOn('basic_monthly', { label: 'par_plenty' })
  const gs = await burst(6, u, () => Q('welder'))
  t.eq(gs.every((g) => g.ok), true)
  t.eq(gs.filter((g) => g.counted).length, 1, 'only one pays')
  t.eq(await used(u), 1, 'one use, not six')
  t.eq(await seen().countDocuments({ userId: u }), 1)
  // and each of the six is released cleanly: a later failure of the payer gives back exactly its own use
  const payer = gs.find((g) => g.counted)
  await payer.settle(false)
  t.eq(await used(u), 0, 'the payer failed: its use is back')
  t.eq(await seen().countDocuments({ userId: u }), 0, 'and its claim is gone')
})

await t.test('two people: the same query by two people is two searches, and one person using the last use does not touch the other', async () => {
  const a = await personOn('basic_monthly', { label: 'apart_a' })
  const b = await personOn('basic_monthly', { label: 'apart_b' })
  t.eq([(await jobSearchGuard(a, Q('chef'))).counted, (await jobSearchGuard(b, Q('chef'))).counted], [true, true])
  const c = await personOn('free', { label: 'apart_c' })
  const d = await personOn('free', { label: 'apart_d' })
  await spendSearches(c, 4)
  await spendSearches(d, 5)
  const both = await Promise.all([jobSearchGuard(c, Q('baker')), jobSearchGuard(d, Q('baker'))])
  t.eq(both.map(outcome), ['paid', 'QUOTA_EXCEEDED'])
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
