// Release 17 -- role-family search quality, on REAL public job titles.
//
// tests/jobs/fixtures/role-family-titles.json holds 1,445 live roles (title, company, place, workplace type -- nothing else) read from the
// public careers pages of the companies in the registry by the Release 17 sweep (Greenhouse, Lever, Ashby, Workday, SmartRecruiters), plus
// every India-located role of that corpus. They are loaded into the REAL company-source service (the light index, the ranking, the
// hydration) over an in-memory stand-in for the one Mongo collection, exactly as tests/jobs/job-search-coverage.mjs does.
//
// What is pinned:
//   A. the pure helpers (search-helpers.js): query plans (abbreviations, plurals, filler, whole-word short terms), scores, place names, the
//      alias-aware location filter, the sort order, the JOB_SEARCH_RANKING switch;
//   B. per role family, the top 5 of a worldwide search are that role -- also when it is typed the way people type it (SDE, SWE, QA, SDET, PM,
//      TPM, SDR, BDR, BDE, CSM, SRE, plurals, "front-end", "jobs" / "in" filler);
//   C. an "India" search returns India-located roles only and finds the ones whose text never says India ("Hyderabad, Telangana");
//      Bangalore = Bengaluru, Gurgaon = Gurugram, Bombay = Mumbai, Madras = Chennai; a remote role of another country is not an India result;
//   D. nothing that the old ranking found and that really is the asked-for role is lost (recall), and ranking="legacy" is the old ranking exactly;
//   E. speed: ranking 40,000 light rows takes a fraction of a second.
// Run: npm run test:role-family-search   (= node --import ./scripts/lib/register-at-alias.mjs tests/jobs/role-family-search.mjs)
import { readFileSync } from 'node:fs'
import { matchesQuery } from '../_support/fake-mongo.mjs'
// Nov 2026: these tests are about ranking by role family (roles in many cities). The region rule (only India, Australia, the UK and the UAE) has its own suites, so it is switched off here.
process.env.JOB_REGIONS = 'ALL'

let failures = 0; let passed = 0
function assert(cond, label) {
  if (cond) { passed++; console.log(`ok — ${label}`) } else { failures++; console.error(`FAIL: ${label}`) }
}
async function section(name, fn) {
  try { await fn() } catch (e) { failures++; console.error(`FAIL: section "${name}" threw ${e?.name || 'Error'}: ${String(e?.message || e).slice(0, 300)}`) }
}

const H = await import('../../services/jobs/search-helpers.js')
const { createCompanySourceService } = await import('../../services/jobs/sources/company-source.service.js')
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/role-family-titles.json', import.meta.url), 'utf8'))
const ROWS = FIXTURE.rows.map(([title, company, location, workplace]) => ({ title, company, location, workplace }))

// ------------------------------------------------------------------------------------------------ the Mongo stand-in
const DAY = 86400e3
const NOW = Date.parse('2026-11-04T06:00:00.000Z')
function toDoc(r, i) {
  return {
    _id: i + 1, title: r.title, company: r.company, location: r.location, workplace_type: r.workplace, status: 'active',
    posted_at: new Date(NOW - (i % 30) * DAY).toISOString(), date_unknown: false, source: 'direct:greenhouse:fixture', source_job_id: String(i),
    first_seen_at: new Date(NOW - (i % 30) * DAY).toISOString(), last_seen_at: new Date(NOW).toISOString(), content_hash: 'x', dedup_key: `fixture:${i}`, created_at: new Date(NOW).toISOString(),
  }
}
class FakeCol {
  constructor(docs) { this.docs = docs }
  find(filter = {}, options = {}) {
    const preds = Object.entries(filter).map(([k, cond]) => {
      if (cond && typeof cond === 'object' && Array.isArray(cond.$in)) { const set = new Set(cond.$in.map(String)); return d => set.has(String(d[k])) }
      return d => matchesQuery(d, { [k]: cond })
    })
    let limit = Infinity
    const rows = () => { const out = []; for (const d of this.docs) { if (preds.every(p => p(d))) { out.push(d); if (out.length >= limit) break } } return out }
    const shape = d => { if (!options.projection) return { ...d }; const o = { _id: d._id }; for (const k of Object.keys(options.projection)) if (options.projection[k] && k in d) o[k] = d[k]; return o }
    const cursor = {
      limit(n) { limit = n; return cursor },
      async toArray() { return rows().map(shape) },
      async *[Symbol.asyncIterator]() { for (const d of rows()) yield shape(d) },
    }
    return cursor
  }
}
const empty = { find() { const c = { sort: () => c, limit: () => c, skip: () => c, async toArray() { return [] }, async *[Symbol.asyncIterator]() {} }; return c } }
function makeService(rows, ranking) {
  const col = new FakeCol(rows.map(toDoc))
  return createCompanySourceService({
    getDb: async () => ({ collection: n => (n === 'ingested_company_jobs' ? col : empty) }),
    log: () => {}, windowNow: () => NOW,
    searchIndexOptions: { now: () => NOW, ...(ranking ? { ranking } : {}) },
  })
}
const refined = makeService(ROWS, 'refined')
const legacy = makeService(ROWS) // the factory default is the old ranking
const search = (svc, query, location = '', limit = 500) => svc.searchActiveJobs({ query, location, limit })
const top = async (svc, query, location, n = 5) => (await search(svc, query, location)).slice(0, n)
const titles = list => list.map(j => `${j.title} | ${j.company} | ${j.location}`)

// ------------------------------------------------------------------------------------------------ the judge's place rule (independent of the code)
const INDIA_TEXT = /\bindia\b|\bbengaluru\b|\bbangalore\b|\bhyderabad\b|\bmumbai\b|\bpune\b|\bgurgaon\b|\bgurugram\b|\bnoida\b|\bdelhi\b|\bchennai\b|\bkolkata\b|\bahmedabad\b|\bkochi\b|\bjaipur\b|\bkarnataka\b|\bmaharashtra\b|\btelangana\b|\btamil nadu\b|\bharyana\b|\buttar pradesh\b|\bwest bengal\b|\bkerala\b/i
const isIndiaText = loc => INDIA_TEXT.test(loc)
const indiaRows = ROWS.filter(r => isIndiaText(r.location))
const indiaWithoutTheWord = indiaRows.filter(r => !/india/i.test(r.location))

// ===================================================================================================== A. the pure helpers
await section('A. helpers', async () => {
  assert(H.resolveRankingMode({}) === 'refined' && H.resolveRankingMode({ JOB_SEARCH_RANKING: 'refined' }) === 'refined', 'A1: JOB_SEARCH_RANKING unset (or "refined") means the refined ranking')
  assert(['legacy', 'off', '0', 'false', 'no', ' LEGACY '].every(v => H.resolveRankingMode({ JOB_SEARCH_RANKING: v }) === 'legacy'), 'A2: legacy / off / 0 / false / no (any case) switch back to the old ranking')
  assert(H.normalizeSearchText('Sr. Software-Engineer (Back End) C++/.NET & Cloud') === 'senior software engineer backend cplusplus dotnet and cloud', 'A3: punctuation, "Sr.", "Back End", C++ and .NET are normalised')
  assert(H.normalizeSearchText(null) === '' && H.normalizeSearchText('  ') === '' && H.normalizeSearchText(42) === '42', 'A4: nothing, blanks and numbers are safe')

  const sde = H.planQuery('sde')
  assert(!sde.legacy && sde.groups.length === 1 && sde.groups[0].alts.includes('software engineer') && sde.groups[0].alts.includes('software developer'), 'A5: "sde" means software engineer / software developer')
  assert(H.planQuery('swe').groups[0] === H.planQuery('SDE').groups[0] || H.planQuery('swe').groups[0].alts === H.planQuery('sde').groups[0].alts, 'A6: SDE and SWE are the same idea')
  const filler = H.planQuery('Software Engineer jobs in Bangalore')
  assert(filler.groups.length === 2 && !filler.groups.some(g => g.alts.includes('jobs') || g.alts.includes('in')), 'A7: "jobs" and "in" are filler, not words every job must contain')
  assert(H.planQuery('software engineers').groups[0].alts.includes('software engineer'), 'A8: a plural finds the singular')
  assert(H.planQuery('the').legacy === true && H.planQuery('').legacy === true && H.planQuery('a').legacy === true, 'A9: a query with nothing left after filler falls back to the old word test')
  const front = H.planQuery('front-end developer')
  assert(front.groups[0].alts.includes('frontend') && front.groups[1].alts.includes('engineer'), 'A10: "front-end developer" = frontend, and a developer is also an engineer next to a technical word')

  const sc = (q, title, company = 'Acme') => { const t = H.normalizeSearchText(title); return H.scoreWithPlan(`${t} ${H.normalizeSearchText(company)}`, t.length, H.planQuery(q)) }
  assert(sc('pm', 'Shipment Coordinator') === 0 && sc('pm', 'Product Manager, Growth') > 0, 'A11: "pm" is a product manager, not the letters inside "shipment"')
  assert(sc('java', 'JavaScript Developer') === 0 && sc('java', 'Senior Java Developer') > 0, 'A12: "java" is not "JavaScript"')
  assert(sc('ai', 'Airbnb Host Support') === 0 && sc('ai engineer', 'AI Engineer') > 0, 'A13: "ai" is a whole word, not the start of "Airbnb"')
  assert(sc('intern', 'Internal Tools Engineer') === 0 && sc('intern', 'Software Engineering Intern') > 0, 'A14: "intern" is not "internal"')
  assert(sc('software engineer', 'Software Engineer II') > sc('software engineer', 'Senior Sales Engineer') && sc('senior software engineer', 'Software Engineer II') > sc('senior software engineer', 'Senior Sales Engineer'), 'A15: the role words outweigh the seniority word: "Software Engineer II" beats "Senior Sales Engineer" for "senior software engineer"')
  assert(sc('software engineer', 'Software Engineer') > sc('software engineer', 'Staff Software Engineer, Data Platform, Growth'), 'A16: of two equal matches the title that IS the role beats the long one')
  assert(sc('software engineer', 'Software Engineer') > sc('software engineer', 'Engineering Manager, Software') && sc('software engineer', 'Software Engineer') > sc('software engineer', 'Software Engineer Intern'), 'A17: a query for the role does not rank its manager or its internship first')
  assert(sc('engineering manager', 'Engineering Manager, Platform') >= sc('engineering manager', 'Software Engineer, Platform') && sc('software engineer intern', 'Software Engineer Intern') > sc('software engineer intern', 'Software Engineer'), 'A18: ...unless the query asks for the manager or the internship')
  assert(sc('qa', 'Software Engineer in Test') > 0 && sc('sdet', 'QA Engineer') > 0 && sc('sre', 'Site Reliability Engineer') > 0 && sc('csm', 'Customer Success Manager') > 0 && sc('bdr', 'Sales Development Representative') > 0, 'A19: QA / SDET / SRE / CSM / BDR find their other names')
  assert(sc('data engineer', 'Data Engineer') > 0 && sc('data engineer', 'Database Administrator') === 0, 'A20: "data" is a whole word: not "Database"')
  assert(sc('stripe', 'Software Engineer', 'Stripe') > 0, 'A21: a company name is still searchable')
  assert(sc('c++', 'C++ Developer', 'R') > 0 && sc('.net developer', 'Senior .NET Developer') > 0, 'A22: c++ and .NET still work')

  const same = (place, text) => H.makeLocationMatcher(place)(text.toLowerCase())
  assert(same('bengaluru', 'Bangalore, India') && same('bangalore', 'Bengaluru, KA') && same('bengaluru', 'Bengaluru'), 'A23: Bangalore = Bengaluru, both ways')
  assert(same('gurgaon', 'Gurugram, Haryana') && same('gurugram', 'Gurgaon') && same('bombay', 'Mumbai, MH') && same('mumbai', 'Bombay') && same('madras', 'Chennai, TN') && same('chennai', 'Madras'), 'A24: Gurgaon = Gurugram, Bombay = Mumbai, Madras = Chennai')
  assert(same('india', 'Hyderabad, Telangana') && same('india', 'Pune') && same('india', 'Remote - India') && same('india', 'IN - Bengaluru, India'), 'A25: "India" finds India, and the cities and states of India even when the word India is not in the text')
  assert(!same('india', 'Remote - USA') && !same('india', 'Remote') && !same('india', 'Dublin, Ireland') && !same('india', 'Indianapolis, IN') && !same('india', 'Lisbon, Portugal'), 'A26: ...and does not find other places, remote roles of other places, or "Indianapolis"')
  assert(same('karnataka', 'Bengaluru, India') && same('maharashtra', 'Pune, India') && !same('karnataka', 'Mumbai'), 'A27: a state finds its cities')
  assert(same('Paris', 'paris, france') && !same('paris', 'comparison, texas'), 'A28: any other place is still the plain text test')

  const jobs = [{ title: 'A', location: 'Bangalore' }, { title: 'B', location: 'Hyderabad, Telangana' }, { title: 'C', location: 'Remote - USA' }]
  assert(H.applyFilters(jobs, { location: 'Bengaluru' }).length === 0 && H.applyFilters(jobs, { location: 'India' }).length === 0, 'A29: by default applyFilters is the plain substring test, as before')
  assert(H.applyFilters(jobs, { location: 'Bengaluru' }, { locationAliases: true }).map(j => j.title).join() === 'A' && H.applyFilters(jobs, { location: 'India' }, { locationAliases: true }).map(j => j.title).join() === 'A,B', 'A30: with locationAliases the other names and the inside of India count')

  const a = { title: 'covers query fully', match: 40, search_rank: 1006 }; const b = { title: 'covers half', match: 95, search_rank: 505 }
  assert(H.applySort([b, a], 'best_match')[0] === a, 'A31: best_match puts what answers the query before the personal fit')
  const c = { title: 'c', match: 40, search_rank: 1000 }; const d = { title: 'd', match: 90, search_rank: 1000 }
  assert(H.applySort([c, d], 'best_match')[0] === d, 'A32: ...and orders equally good answers by the personal fit')
  assert(H.applySort([{ match: 40 }, { match: 90 }], 'best_match')[0].match === 90 && H.applySort([{ match: 40 }, { match: 90 }], 'best_match').length === 2, 'A33: without a search_rank best_match is the old order by match')
  assert(H.searchRankForJob({ title: 'Software Engineer', company: 'X' }, H.planQuery('sde')) >= 1000, 'A34: searchRankForJob() scores a job object')
})

// ===================================================================================================== B. role families, worldwide
const FAMILIES = [
  // [query typed, what the top 5 titles must say]
  ['software engineer', /software (development )?(engineer|developer)|\bsde\b|\bswe\b/i],
  ['sde', /software (development )?(engineer|developer)|\bsde\b|\bswe\b/i],
  ['SWE', /software (development )?(engineer|developer)|\bsde\b|\bswe\b/i],
  ['software developer', /software (development )?(engineer|developer)|\bsde\b|\bswe\b/i],
  ['software engineers jobs', /software (development )?(engineer|developer)|\bsde\b|\bswe\b/i],
  ['backend engineer', /back-?end/i],
  ['front-end developer', /front-?end|\bui\b|\bweb\b|react/i],
  ['full stack developer', /full[- ]?stack/i],
  ['devops engineer', /devops|sre|reliability|production engineer|infrastructure|cloud/i],
  ['sre', /sre|reliability|devops|production engineer|infrastructure|cloud/i],
  ['data engineer', /data/i],
  ['data scientists', /scientist/i],
  ['machine learning engineer', /machine learning|\bml\b|\bai\b/i],
  ['ml engineer', /machine learning|\bml\b|\bai\b/i],
  ['qa engineer', /\bqa\b|quality|test|sdet|validation/i],
  ['sdet', /\bqa\b|quality|test|sdet|validation/i],
  ['security engineer', /security/i],
  ['product manager', /product (manager|owner|management|lead)/i],
  ['pm', /product (manager|owner|management|lead)|\bpm\b/i],
  ['tpm', /program manager|\btpm\b/i],
  ['project manager', /project|program|delivery/i],
  ['product designer', /design/i],
  ['ux designer', /design|\bux\b|user experience/i],
  ['solutions engineer', /solution|sales engineer|pre-?sales|customer engineer|forward deployed/i],
  ['account executive', /account executive|sales/i],
  ['sdr', /development|\bsdr\b|\bbdr\b|\bbde\b/i],
  ['bdr', /development|\bsdr\b|\bbdr\b|\bbde\b/i],
  ['bde', /development|\bsdr\b|\bbdr\b|\bbde\b/i],
  ['csm', /customer success|\bcsm\b/i],
  ['customer success manager', /customer success|\bcsm\b/i],
  ['recruiters', /recruit|talent|sourc/i],
  ['hr business partner', /\bhr\b|people|human resources|hrbp/i],
  ['intern', /intern|student|graduate|trainee|apprentice|entry|early career|campus/i],
  ['engineering manager', /(engineering|software|development|data|platform) manager|manager, (engineering|software)|head of engineering|engineering lead|director/i],
]
const FAMILY = new Map(FAMILIES)
await section('B. role families worldwide', async () => {
  for (const [q, re] of FAMILIES) {
    const t = await top(refined, q, '', 5)
    assert(t.length === 5 && t.every(j => re.test(j.title)), `B: "${q}" -> the top 5 are that role: ${titles(t).map(x => x.split(' | ')[0]).join(' / ')}`)
  }
  // the same job typed differently lands on the same top: the abbreviations are not second-class
  const A = (await top(refined, 'software engineer', '', 5)).map(j => j.title).join()
  const B = (await top(refined, 'sde', '', 5)).map(j => j.title).join()
  const T = (await top(legacy, 'sde', '', 5))
  assert(A.length > 0 && T.every(j => !/software engineer/i.test(j.title)), 'B: (documents the old behaviour) the old ranking does not know that "sde" is a software engineer')
  assert(A.split(',').filter(x => B.split(',').includes(x)).length >= 3, 'B: "sde" and "software engineer" share most of their top 5')
})

// ===================================================================================================== C. India and Bengaluru
await section('C. India first', async () => {
  assert(indiaRows.length >= 100 && indiaWithoutTheWord.length >= 5, `C0: the fixture holds ${indiaRows.length} India roles, ${indiaWithoutTheWord.length} of them never say "India" in their place text`)
  for (const [q, re] of [['software engineer', FAMILY.get('software engineer')], ['sde', FAMILY.get('sde')], ['product manager', FAMILY.get('product manager')], ['customer support', /support|service|care/i], ['recruiters', FAMILY.get('recruiters')], ['data scientists', FAMILY.get('data scientists')]]) {
    const all = await search(refined, q, 'India')
    const t = all.slice(0, 5)
    assert(all.length > 0 && all.every(j => isIndiaText(j.location)), `C: "${q}" in India -> every one of the ${all.length} results is in India`)
    assert(t.length > 0 && t.every(j => re.test(j.title)), `C: "${q}" in India -> the top ${t.length} are that role (${titles(t).map(x => x.split(' | ')[0]).join(' / ')})`)
  }
  const newAll = await search(refined, 'engineer', 'India')
  const oldAll = await search(legacy, 'engineer', 'India')
  assert(newAll.some(j => !/india/i.test(j.location)) && !oldAll.some(j => !/india/i.test(j.location) && j.workplace_type !== 'remote'), 'C: the roles of Indian cities that never say "India" are found now (the old test only found the word)')
  assert(!newAll.some(j => /remote/i.test(j.location) && !isIndiaText(j.location)), 'C: a remote role of another country is not an India result')
  const bangalore = (await search(refined, 'software engineer', 'Bangalore')).map(j => j.source_job_id).sort().join()
  const bengaluru = (await search(refined, 'software engineer', 'Bengaluru')).map(j => j.source_job_id).sort().join()
  assert(bangalore.length > 0 && bangalore === bengaluru, 'C: "Bangalore" and "Bengaluru" return the same roles')
  const oldBengaluru = (await search(legacy, 'software engineer', 'Bengaluru')).filter(j => /bangalore/i.test(j.location)).length
  const newBengaluru = (await search(refined, 'software engineer', 'Bengaluru')).filter(j => /bangalore/i.test(j.location)).length
  assert(newBengaluru > oldBengaluru, `C: roles written "Bangalore" are found by a "Bengaluru" search (${newBengaluru}, were ${oldBengaluru})`)
  assert((await search(refined, 'software engineer', 'Gurgaon')).length === (await search(refined, 'software engineer', 'Gurugram')).length && (await search(refined, 'engineer', 'Mumbai')).length === (await search(refined, 'engineer', 'Bombay')).length, 'C: Gurgaon = Gurugram and Mumbai = Bombay')
  assert((await search(refined, 'engineer', 'Karnataka')).every(j => /bengaluru|bangalore|karnataka|mysuru|mysore/i.test(j.location)) && (await search(refined, 'engineer', 'Karnataka')).length > 0, 'C: a state finds the roles of its cities')
  const worldwide = await search(refined, 'software engineer', '')
  assert(worldwide.some(j => !isIndiaText(j.location)) && worldwide.length > (await search(refined, 'software engineer', 'India')).length, 'C: no place -> no narrowing')
})

// ===================================================================================================== D. recall and the switch
const legacyScore = (job, query) => { // verbatim copy of the old relevance function
  const q = String(query || '').toLowerCase().trim(); if (!q) return 0
  const tokens = q.split(/\s+/).filter(t => t.length > 1)
  const hay = `${job.title || ''} ${job.company || ''}`.toLowerCase()
  let hits = 0; for (const t of tokens) if (hay.includes(t)) hits++
  return Math.round((hits / Math.max(tokens.length, 1)) * 100)
}
await section('D. recall and the switch', async () => {
  for (const [q, re] of [['software engineer', FAMILY.get('software engineer')], ['data scientist', /data scientist/i], ['product manager', FAMILY.get('product manager')], ['account executive', /account executive/i], ['recruiter', /recruit/i], ['customer success manager', FAMILY.get('customer success manager')], ['security engineer', /security/i], ['technical program manager', /program manager/i]]) {
    const old = (await search(legacy, q, '', 1000)).filter(j => re.test(j.title) && legacyScore(j, q) === 100).map(j => j.source_job_id)
    const now = new Set((await search(refined, q, '', 1000)).map(j => j.source_job_id))
    assert(old.length > 0 && old.every(id => now.has(id)), `D: "${q}" -> all ${old.length} roles that the old ranking found with a full match are still found`)
  }
  // ranking: 'legacy' is the old ranking exactly: score descending, natural order within a score, on real titles
  for (const q of ['software engineer', 'product manager', 'sde', 'engineering manager india']) {
    const expected = ROWS.map((r, i) => ({ r, i, s: legacyScore(r, q) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s || a.i - b.i).slice(0, 500).map(x => String(x.i))
    const got = (await search(legacy, q)).map(j => j.source_job_id)
    assert(got.join() === expected.join(), `D: ranking "legacy" returns exactly the old order for "${q}" (${got.length} roles)`)
  }
  assert((await search(legacy, 'engineer', 'India')).every(j => /india/i.test(j.location) || j.workplace_type === 'remote'), 'D: ranking "legacy" keeps the old place test (the word, or a remote role)')
  assert(refined.searchIndex.stats().rows === ROWS.length && legacy.searchIndex.stats().rows === ROWS.length, 'D: both rankings index every live role')
})

// ===================================================================================================== E. speed
await section('E. speed', async () => {
  const big = []
  for (let i = 0; big.length < 40000; i++) { const r = ROWS[i % ROWS.length]; big.push({ ...r, title: i < ROWS.length ? r.title : `${r.title} (${i})` }) }
  const svc = makeService(big, 'refined')
  await search(svc, 'software engineer') // builds the 40,000 row index
  const rows = svc.searchIndex.stats().rows
  assert(rows === 40000, `E1: the index holds ${rows} rows`)
  const timeOf = async (q, loc) => { const t0 = process.hrtime.bigint(); const out = await search(svc, q, loc); return { ms: Number(process.hrtime.bigint() - t0) / 1e6, n: out.length } }
  const cases = [['software engineer', ''], ['sde', 'India'], ['software engineer', 'Bengaluru'], ['qa engineer jobs in india', 'India'], ['intern', '']]
  let worst = 0
  for (const [q, loc] of cases) {
    const runs = []; for (let k = 0; k < 3; k++) runs.push(await timeOf(q, loc))
    const best = Math.min(...runs.map(r => r.ms)); worst = Math.max(worst, best)
    assert(runs[0].n > 0 && best < 800, `E: ranking 40,000 rows for "${q}"${loc ? ` in ${loc}` : ''} -> ${runs[0].n} results in ${best.toFixed(0)} ms (limit 800)`)
  }
  const oldSvc = makeService(big)
  await search(oldSvc, 'software engineer')
  const t0 = process.hrtime.bigint(); await search(oldSvc, 'software engineer'); const oldMs = Number(process.hrtime.bigint() - t0) / 1e6
  assert(worst < Math.max(800, oldMs * 12), `E: the refined ranking costs the same order as the old one (worst ${worst.toFixed(0)} ms, old "software engineer" ${oldMs.toFixed(0)} ms)`)
  const approx = svc.searchIndex.stats().approxBytes; const approxOld = oldSvc.searchIndex.stats().approxBytes
  assert(approx < 40000 * 400, `E: the index stays small: ~${(approx / 1048576).toFixed(1)} MB for 40,000 rows (old ranking ~${(approxOld / 1048576).toFixed(1)} MB)`)
})

console.log(`\n${passed} passed, ${failures} failed`)
if (failures) process.exit(1)
console.log('All role-family search assertions passed.')
