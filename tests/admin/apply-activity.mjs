#!/usr/bin/env node
// Release 17 -- Admin -> Applications: the owner's read-only view of Apply activity.
//
// What is tested (against the REAL services/admin/apply-activity.js, never a copy):
//   A. the pure summary: window counts at their exact edges, distinct people, top companies and sources, the 14 day bars
//      (zero days included, the viewer's time zone), the 20 most recent with masked people, hostile or broken rows
//   B. the data layer on an in-memory stand-in for the driver: only Apply-made records are read (manual "Add application" rows are
//      not), the read is bounded (time window, row cap, projection before the sort, maxTimeMS), the all-time numbers degrade to null
//      instead of breaking the page, and nothing is ever written
//   C. the menu helper and the static wiring (the route sits inside the one admin guard; the page and the menu entry exist)
//   D. optional: the same data layer against a REAL MongoDB (scratch database, dropped afterwards). It prints SKIP when no server
//      answers within 2.5 s, and it is the one check that the real server accepts the exact query shapes used here.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/admin/apply-activity.mjs
// Optional real-server section: NCJ_TEST_MONGO_URL (default mongodb://127.0.0.1:27018), NCJ_TEST_DB_PREFIX (default ncj_applyact_).

import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

let failures = 0
let passed = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else { passed++; console.log(`ok — ${label}`) }
}

process.env.MONGO_URL = process.env.MONGO_URL || 'mongodb://fake-for-apply-activity-test/'
const mod = await import('../../services/admin/apply-activity.js')
const { summarizeApplyActivity, loadApplyActivity, applyActivityReport, sourceFamily, scrubText, APPLY_FILTER, ROW_CAP, RECENT_LIMIT, TOP_LIMIT, DAYS_BARS } = mod

const HOUR = 3600e3
const DAY = 24 * HOUR
const NOW = Date.parse('2026-11-04T10:00:00.000Z')
const iso = (msAgo) => new Date(NOW - msAgo).toISOString()
let seq = 0
const row = (over = {}) => ({ userId: 'user_2aBcDeFgHiJkLmNoPqRsT', company: 'Acme', role: 'Backend Engineer', source: 'direct:greenhouse:acme', job_source: 'direct:greenhouse:acme', createdAt: iso(HOUR), ...over, _n: ++seq })

// ============================================================================================================
// A. the pure summary
// ============================================================================================================
{
  assert(DAYS_BARS === 14 && RECENT_LIMIT === 20 && TOP_LIMIT === 10 && ROW_CAP >= 5000, 'A0: the brief\'s numbers: 14 bars, 20 recent, top 10, and a row cap that is a safety net not a limit anyone meets')

  // window edges: inclusive at exactly 24 h / 7 d / 30 d, out one millisecond earlier
  const rows = [
    row({ userId: 'u1', createdAt: iso(0) }),
    row({ userId: 'u1', createdAt: iso(DAY) }),                // exactly 24 h: in
    row({ userId: 'u2', createdAt: iso(DAY + 1) }),            // 24 h + 1 ms: only in 7 d
    row({ userId: 'u2', createdAt: iso(7 * DAY) }),            // exactly 7 d: in 7 d
    row({ userId: 'u3', createdAt: iso(7 * DAY + 1) }),        // only in 30 d
    row({ userId: 'u3', createdAt: iso(30 * DAY) }),           // exactly 30 d: in 30 d
    row({ userId: 'u4', createdAt: iso(30 * DAY + 1) }),       // out of every window
  ]
  const s = summarizeApplyActivity({ rows, now: NOW, allTime: { applies: 9, users: 5 } })
  assert(s.counts.last_24h === 2 && s.counts.last_7d === 4 && s.counts.last_30d === 6, `A1: window counts respect the exact edges (24h ${s.counts.last_24h}, 7d ${s.counts.last_7d}, 30d ${s.counts.last_30d}; expected 2, 4, 6)`)
  assert(s.counts.all_time === 9 && s.distinct_users.all_time === 5, 'A2: the all-time numbers are the ones the data layer counted, passed through untouched')
  assert(s.distinct_users.last_24h === 1 && s.distinct_users.last_7d === 2 && s.distinct_users.last_30d === 3, `A3: distinct people per window (1, 2, 3; got ${s.distinct_users.last_24h}, ${s.distinct_users.last_7d}, ${s.distinct_users.last_30d})`)
  assert(s.window_days === 30 && typeof s.generated_at === 'string' && s.generated_at === new Date(NOW).toISOString(), 'A4: window length and an injected clock')

  // zero and null all-time
  const empty = summarizeApplyActivity({ rows: [], now: NOW, allTime: null })
  assert(empty.counts.last_24h === 0 && empty.counts.last_7d === 0 && empty.counts.last_30d === 0 && empty.counts.all_time === null && empty.distinct_users.all_time === null, 'A5: no rows -> zeros, and an all-time that could not be counted stays null (never shown as 0)')
  assert(empty.per_day_14d.length === 14 && empty.per_day_14d.every(d => d.count === 0) && empty.recent.length === 0 && empty.top_companies_30d.length === 0 && empty.top_sources_30d.length === 0, 'A6: ... 14 zero bars and empty lists')
  assert(summarizeApplyActivity({ rows: undefined, now: NOW }).counts.last_30d === 0 && summarizeApplyActivity({ rows: [null, 5, 'x', {}], now: NOW }).counts.last_30d === 0, 'A6b: missing or junk input never throws')

  // top companies and sources
  const names = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta', 'Theta', 'Iota', 'Kappa', 'Lambda', 'Mu']
  const many = []
  names.forEach((n, i) => { for (let k = 0; k <= (names.length - i) % 5 + (i === 0 ? 6 : 0); k++) many.push(row({ company: n, createdAt: iso(HOUR * (k + 1)) })) })
  many.push(row({ company: '  ACME   Corp ', createdAt: iso(2 * HOUR) }), row({ company: 'acme corp', createdAt: iso(3 * HOUR) }), row({ company: 'Acme Corp', createdAt: iso(4 * HOUR) }))
  const t = summarizeApplyActivity({ rows: many, now: NOW })
  assert(t.top_companies_30d.length === TOP_LIMIT, `A7: at most ${TOP_LIMIT} companies (13 distinct names here, got ${t.top_companies_30d.length})`)
  const acme = t.top_companies_30d.find(c => /^acme corp$/i.test(c.name))
  assert(acme && acme.count === 3 && acme.name === 'ACME Corp', `A8: "  ACME   Corp ", "acme corp" and "Acme Corp" are ONE company, shown with the spelling of the newest apply, spaces tidied (got ${JSON.stringify(acme)})`)
  assert(t.top_companies_30d.every((c, i, a) => i === 0 || a[i - 1].count > c.count || (a[i - 1].count === c.count && a[i - 1].name.toLowerCase() <= c.name.toLowerCase())), 'A9: sorted by count (high first), ties by name, so the order never flickers between refreshes')
  assert(t.top_companies_30d[0].name === 'Alpha', 'A9b: the biggest company is first')

  const src = summarizeApplyActivity({ rows: [
    row({ job_source: 'direct:greenhouse:airbnb', source: 'direct:greenhouse:airbnb' }), row({ job_source: 'direct:greenhouse:stripe', source: 'direct:greenhouse:stripe' }),
    row({ job_source: 'direct:workday:mastercard' }), row({ job_source: 'adzuna', source: 'adzuna' }), row({ job_source: null, source: 'Reed' }), row({ job_source: '', source: '' }), row({ job_source: undefined, source: undefined }),
  ], now: NOW })
  const bySrc = Object.fromEntries(src.top_sources_30d.map(x => [x.name, x.count]))
  assert(bySrc['direct:greenhouse'] === 2 && bySrc['direct:workday'] === 1 && bySrc.adzuna === 1 && bySrc.reed === 1 && bySrc['(unknown)'] === 2, `A10: sources are grouped by family (every direct:greenhouse:<company> is "direct:greenhouse"), the older "source" field is the fallback, and no source is "(unknown)" (${JSON.stringify(bySrc)})`)
  assert(sourceFamily('direct:Greenhouse:Airbnb') === 'direct:greenhouse' && sourceFamily('adzuna') === 'adzuna' && sourceFamily('  ') === '(unknown)' && sourceFamily(42) === '(unknown)', 'A10b: sourceFamily on its own')

  // 14 day bars, UTC
  const bars = summarizeApplyActivity({ rows: [
    row({ createdAt: '2026-11-04T09:00:00.000Z' }), row({ createdAt: '2026-11-04T00:00:00.000Z' }), row({ createdAt: '2026-11-03T23:59:59.999Z' }),
    row({ createdAt: '2026-10-22T00:00:00.000Z' }), row({ createdAt: '2026-10-21T23:59:59.999Z' }),
  ], now: NOW })
  assert(bars.per_day_14d.length === 14 && bars.per_day_14d[0].day === '2026-10-22' && bars.per_day_14d[13].day === '2026-11-04', `A11: 14 bars, oldest first, the last one is today (${bars.per_day_14d[0].day} .. ${bars.per_day_14d[13].day})`)
  const barMap = Object.fromEntries(bars.per_day_14d.map(d => [d.day, d.count]))
  assert(barMap['2026-11-04'] === 2 && barMap['2026-11-03'] === 1 && barMap['2026-10-22'] === 1 && bars.per_day_14d.reduce((n, d) => n + d.count, 0) === 4, 'A12: a day starts at 00:00:00.000 and ends at 23:59:59.999, and the 15th day back is not drawn')
  assert(bars.counts.last_30d === 5 && bars.tz_offset_minutes === 0, 'A12b: ... but it still counts in the 30 day figure; no offset means UTC days')

  // the viewer's time zone (India is +330)
  const ist = summarizeApplyActivity({ rows: [row({ createdAt: '2026-11-04T20:00:00.000Z' }), row({ createdAt: '2026-11-04T18:29:59.999Z' })], now: Date.parse('2026-11-04T21:00:00.000Z'), tzOffsetMinutes: 330 })
  const istMap = Object.fromEntries(ist.per_day_14d.map(d => [d.day, d.count]))
  assert(ist.per_day_14d[13].day === '2026-11-05' && istMap['2026-11-05'] === 1 && istMap['2026-11-04'] === 1 && ist.tz_offset_minutes === 330, `A13: with +05:30 a 20:00 UTC apply is on the NEXT calendar day and the last bar is the viewer's today (${JSON.stringify(istMap)})`)
  for (const bad of [NaN, Infinity, 'x', null, undefined, 99999, -99999, 3.7]) {
    const r = summarizeApplyActivity({ rows: [], now: NOW, tzOffsetMinutes: bad })
    assert(Number.isInteger(r.tz_offset_minutes) && Math.abs(r.tz_offset_minutes) <= 840 && r.per_day_14d.length === 14, `A14: a nonsense time zone offset (${String(bad)}) is clamped to a whole number of minutes within +-14 h (got ${r.tz_offset_minutes})`)
  }

  // recent, masked
  const rec = []
  for (let i = 0; i < 30; i++) rec.push(row({ userId: `user_2realId${String(i).padStart(2, '0')}abcdefXYZ9`, company: `Co${i}`, role: `Role ${i}`, createdAt: iso(i * 1000 + 5) }))
  const r = summarizeApplyActivity({ rows: rec.slice().reverse(), now: NOW })
  assert(r.recent.length === RECENT_LIMIT && r.recent[0].company === 'Co0' && r.recent[19].company === 'Co19', 'A15: the 20 newest applies, newest first (whatever order the rows arrive in)')
  assert(r.recent.every(x => x.user && x.user !== '' && !/user_2realId\d\dabcdefXYZ9/.test(x.user) && /…/.test(x.user)), `A16: every person is a masked id (first 8 and last 4 characters) and never the raw id (${r.recent[0].user})`)
  assert(!JSON.stringify(r).includes('user_2realId00abcdefXYZ9') && !JSON.stringify(r).includes('2realId01abcdef'), 'A17: the raw id appears nowhere in the whole report')
  assert(r.recent[0].at === iso(5) && Object.keys(r.recent[0]).sort().join() === 'at,company,role,source,user', `A18: a recent row has exactly company, role, source, at, user (got ${Object.keys(r.recent[0]).sort().join()})`)

  // hostile and broken rows
  const evil = summarizeApplyActivity({ rows: [
    row({ company: 'Evil <bob.smith@example.com> Ltd', role: 'x'.repeat(500), source: 'direct:greenhouse:a\u202eb', userId: 'someone@example.com', createdAt: iso(1000) }),
    row({ company: '\u0000\u0007  ', role: null, source: 5, userId: null, createdAt: iso(2000) }),
    row({ company: { $ne: 1 }, role: ['a'], userId: { $gt: '' }, createdAt: iso(3000) }),
    row({ createdAt: 'not a date' }), row({ createdAt: undefined }), row({ createdAt: 12345 }), row({ createdAt: null }),
  ], now: NOW })
  const ej = JSON.stringify(evil)
  assert(evil.counts.last_30d === 3 && evil.recent.length === 3, `A19: rows with no readable date are ignored (3 of 7 counted, got ${evil.counts.last_30d})`)
  assert(!ej.includes('bob.smith') && !ej.includes('someone@example.com'), 'A20: an e-mail address typed into a company, a role or an id never reaches the report in full')
  assert(evil.recent.find(x => x.company.startsWith('Evil')).company === 'Evil <***@***> Ltd' && evil.recent.find(x => x.company.startsWith('Evil')).user === 'so***ne@example.com', 'A20b: in free text an address becomes ***@***, and an id that is an address is masked the way the Admin Access page masks addresses')
  assert(evil.recent[0].role.length <= 120 && evil.recent[0].company.length <= 80, `A21: long text is cut (role ${evil.recent[0].role.length} <= 120)`)
  assert(evil.recent.every(x => !/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(Object.values(x).join(''))), 'A22: control and direction-changing characters are removed')
  assert(evil.recent.every(x => typeof x.company === 'string' && typeof x.role === 'string' && typeof x.source === 'string' && typeof x.user === 'string'), 'A23: every field of a recent row is a plain string even when the stored value was an object, a number or missing')
  assert(scrubText('Acme <a.b+c@d-e.co.uk>', 80) === 'Acme <***@***>' && scrubText('  a \n\t b  ', 80) === 'a b' && scrubText('x'.repeat(10), 5) === 'xxxx…' && scrubText(7, 5) === '', 'A24: scrubText on its own')

  // truncation passes through
  const tr = summarizeApplyActivity({ rows: [row()], now: NOW, truncated: true })
  assert(tr.truncated === true && tr.row_cap === ROW_CAP && summarizeApplyActivity({ rows: [row()], now: NOW }).truncated === false, 'A25: the "more rows than the cap" flag and the cap itself are reported')
}

// ============================================================================================================
// B. the data layer on an in-memory stand-in (it understands exactly the stages and operators the service uses)
// ============================================================================================================
class FakeApplications {
  constructor(docs) { this.docs = docs; this.calls = []; this.writes = 0; this.failAggregate = null }
  _match(d, filter) {
    return Object.entries(filter || {}).every(([k, cond]) => {
      const v = d[k]
      if (cond && typeof cond === 'object' && !Array.isArray(cond)) {
        const ops = Object.keys(cond)
        if (!ops.every(o => ['$type', '$gte', '$ne'].includes(o))) throw new Error(`fake: unsupported operator in ${JSON.stringify(cond)}`)
        if ('$type' in cond && !(cond.$type === 'string' && typeof v === 'string')) return false
        if ('$gte' in cond && !(typeof v === 'string' && v >= cond.$gte)) return false
        if ('$ne' in cond && v === cond.$ne) return false
        return true
      }
      return v === cond
    })
  }
  countDocuments(filter, options) { this.calls.push({ op: 'countDocuments', filter, options }); return Promise.resolve(this.docs.filter(d => this._match(d, filter)).length) }
  aggregate(pipeline, options) {
    this.calls.push({ op: 'aggregate', pipeline, options })
    if (this.failAggregate && this.failAggregate(pipeline)) return { toArray: () => Promise.reject(new Error('maxTimeMS expired')) }
    let rows = this.docs.map(d => ({ ...d }))
    for (const stage of pipeline) {
      const [name] = Object.keys(stage)
      const arg = stage[name]
      if (name === '$match') rows = rows.filter(d => this._match(d, arg))
      else if (name === '$project') rows = rows.map(d => { const o = {}; for (const [k, v] of Object.entries(arg)) if (v === 1 && k in d) o[k] = d[k]; return o })
      else if (name === '$sort') { const [[k, dir]] = Object.entries(arg); rows = rows.slice().sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (dir < 0 ? -1 : 1)) }
      else if (name === '$limit') rows = rows.slice(0, arg)
      else if (name === '$group') {
        const groups = new Map()
        for (const d of rows) {
          const key = arg._id === null ? null : d[String(arg._id).slice(1)]
          const g = groups.get(key) || { _id: key }
          for (const [acc, spec] of Object.entries(arg)) {
            if (acc === '_id') continue
            const [[op, operand]] = Object.entries(spec)
            if (op !== '$sum') throw new Error('fake: only $sum')
            g[acc] = (g[acc] || 0) + (operand === 1 ? 1 : Number(d[String(operand).slice(1)]) || 0)
          }
          groups.set(key, g)
        }
        rows = [...groups.values()]
      } else throw new Error(`fake: unsupported stage ${name}`)
    }
    return { toArray: () => Promise.resolve(rows) }
  }
  find() { throw new Error('fake: the service must use aggregate/countDocuments only') }
  insertOne() { this.writes++; throw new Error('WRITE') } insertMany() { this.writes++; throw new Error('WRITE') }
  updateOne() { this.writes++; throw new Error('WRITE') } updateMany() { this.writes++; throw new Error('WRITE') }
  deleteOne() { this.writes++; throw new Error('WRITE') } deleteMany() { this.writes++; throw new Error('WRITE') }
  bulkWrite() { this.writes++; throw new Error('WRITE') } replaceOne() { this.writes++; throw new Error('WRITE') } findOneAndUpdate() { this.writes++; throw new Error('WRITE') }
}
class FakeDb {
  constructor(col) { this.col = col; this.asked = [] }
  collection(name) { this.asked.push(name); if (name !== 'applications') throw new Error(`unexpected collection ${name}`); return this.col }
}
const heavy = { job_description: 'x'.repeat(5000), snapshot: { ats_score: 80 }, notes: [{ text: 'secret note' }], links: { resumeVersionId: 'r1' }, url: 'https://example.com/apply/1', email: 'owner@example.com' }
const applyDoc = (over) => ({ id: `a${++seq}`, stage: 'preparing', job_key: `greenhouse:${seq}`, job_external_id: String(seq), ...heavy, ...over })

{
  const docs = [
    applyDoc({ userId: 'user_AAAAAAAAAAAA', company: 'Acme', role: 'SRE', job_source: 'direct:greenhouse:acme', source: 'direct:greenhouse:acme', createdAt: iso(2 * HOUR) }),
    applyDoc({ userId: 'user_AAAAAAAAAAAA', company: 'Acme', role: 'Backend', job_source: 'direct:greenhouse:acme', source: 'direct:greenhouse:acme', createdAt: iso(3 * DAY) }),
    applyDoc({ userId: 'user_BBBBBBBBBBBB', company: 'Globex', role: 'PM', job_source: 'adzuna', source: 'adzuna', createdAt: iso(20 * DAY) }),
    applyDoc({ userId: 'user_CCCCCCCCCCCC', company: 'Initech', role: 'QA', job_source: 'direct:workday:initech', createdAt: iso(45 * DAY) }), // older than the window
    // a manual "Add application" row: no job_key, must never be counted as an apply
    { id: 'manual1', userId: 'user_DDDDDDDDDDDD', company: 'Hooli', role: 'Founder', stage: 'saved', job_key: null, job_source: null, createdAt: iso(HOUR), ...heavy },
    { id: 'manual2', userId: 'user_DDDDDDDDDDDD', company: 'Hooli', role: 'Founder', stage: 'saved', createdAt: iso(HOUR), ...heavy }, // no job_key field at all
  ]
  const col = new FakeApplications(docs)
  const db = new FakeDb(col)
  const rep = await loadApplyActivity({ db, now: NOW })
  assert(rep.counts.last_24h === 1 && rep.counts.last_7d === 2 && rep.counts.last_30d === 3, `B1: window counts come from Apply-made records only (manual rows excluded): ${rep.counts.last_24h}, ${rep.counts.last_7d}, ${rep.counts.last_30d} = 1, 2, 3`)
  assert(rep.counts.all_time === 4 && rep.distinct_users.all_time === 3, `B2: all time: 4 applies from 3 people, including the 45 day old one outside the window (got ${rep.counts.all_time} / ${rep.distinct_users.all_time})`)
  assert(rep.distinct_users.last_30d === 2 && rep.top_companies_30d[0].name === 'Acme' && rep.top_companies_30d[0].count === 2, 'B3: distinct people and the top company for 30 days')
  assert(!rep.recent.some(x => x.company === 'Hooli') && !rep.recent.some(x => x.company === 'Initech') && rep.recent.length === 3, 'B4: the recent list holds the three 30-day applies, not the manual rows and not the 45 day old one')
  assert(rep.truncated === false, 'B5: nothing truncated at this size')

  // query shape
  const windowCall = col.calls.find(c => c.op === 'aggregate' && c.pipeline.some(s => s.$limit))
  assert(windowCall && windowCall.pipeline[0].$match, 'B6: the window read is an aggregation that starts with $match')
  const m = windowCall.pipeline[0].$match
  assert(JSON.stringify(m.job_key) === JSON.stringify(APPLY_FILTER.job_key) && m.createdAt.$gte === new Date(NOW - 30 * DAY).toISOString(), `B7: $match = Apply-made records only AND created in the last 30 days (${JSON.stringify(m)})`)
  const stages = windowCall.pipeline.map(s => Object.keys(s)[0])
  assert(stages.join() === '$match,$project,$sort,$limit', `B8: stages are $match, $project, $sort, $limit in that order: the heavy fields are dropped BEFORE the sort (got ${stages.join()})`)
  const proj = windowCall.pipeline[1].$project
  assert(Object.keys(proj).sort().join() === '_id,company,createdAt,job_source,role,source,userId', `B9: the projection keeps only userId, company, role, source, job_source, createdAt (got ${Object.keys(proj).sort().join()})`)
  assert(windowCall.pipeline[3].$limit === ROW_CAP + 1, `B10: the read asks for one more than the cap (${ROW_CAP + 1}) so a truncation can be seen`)
  assert(col.calls.length >= 2 && col.calls.every(c => c.options && Number.isFinite(c.options.maxTimeMS) && c.options.maxTimeMS > 0 && c.options.maxTimeMS <= 10000), `B11: every database call carries a maxTimeMS of at most 10 s (${col.calls.length} calls)`)
  const allTimePipe = col.calls.filter(c => c.op === 'aggregate' && !c.pipeline.some(s => s.$limit))
  assert(allTimePipe.length === 1 && !JSON.stringify(allTimePipe[0].pipeline).includes('createdAt') && JSON.stringify(allTimePipe[0].pipeline[0].$match) === JSON.stringify(APPLY_FILTER), 'B12: the all-time numbers come from ONE server-side count that never transfers a document (match, then group by person, then group again)')
  assert(col.writes === 0 && db.asked.every(n => n === 'applications'), 'B13: nothing was written and no other collection was touched')

  // an all-time failure degrades
  const col2 = new FakeApplications(docs); col2.failAggregate = (p) => !p.some(s => s.$limit)
  const deg = await loadApplyActivity({ db: new FakeDb(col2), now: NOW })
  assert(deg.counts.all_time === null && deg.distinct_users.all_time === null && deg.counts.last_30d === 3, 'B14: when the all-time count fails (timeout) the page still gets the window numbers, with all-time null')
  // the window read failing is a real error
  const col3 = new FakeApplications(docs); col3.failAggregate = (p) => p.some(s => s.$limit)
  let threw = null
  try { await loadApplyActivity({ db: new FakeDb(col3), now: NOW }) } catch (e) { threw = e }
  assert(threw && /maxTimeMS/.test(threw.message), 'B15: when the window read fails the error is raised (the route answers 500 and the page shows its error box), never an empty "0 applies"')

  // the cap
  const capDocs = []
  for (let i = 0; i < 12; i++) capDocs.push(applyDoc({ userId: `user_cap${i}XXXXXXXX`, company: `Cap${i}`, createdAt: iso(i * HOUR + 1) }))
  const capRep = await loadApplyActivity({ db: new FakeDb(new FakeApplications(capDocs)), now: NOW, rowCap: 5 })
  assert(capRep.truncated === true && capRep.row_cap === 5 && capRep.recent.length === 5 && capRep.recent[0].company === 'Cap0' && capRep.recent[4].company === 'Cap4' && capRep.counts.all_time === 12, 'B16: over the cap: truncated is true, the NEWEST rows are the ones kept, and all-time still says 12')

  // the default route entry point
  global.__jobhunter_mongo__ = { client: null, db: new FakeDb(new FakeApplications(docs)), indexed: true }
  const viaDefault = await applyActivityReport({ tzOffsetMinutes: 330 })
  assert(viaDefault.counts.all_time === 4 && viaDefault.tz_offset_minutes === 330 && typeof viaDefault.generated_at === 'string', 'B17: applyActivityReport() reads the shared database handle (the one the app uses) and passes the time zone through')
  delete global.__jobhunter_mongo__
}

// ============================================================================================================
// C. the menu helper and the static wiring
// ============================================================================================================
{
  const { isAdminNavActive } = await import('../../packages/ui/admin/nav-active.js')
  assert(isAdminNavActive('/admin/applications', '/admin/applications') === true, 'C1: a menu entry is active on its own page')
  assert(isAdminNavActive('/admin/applications-config', '/admin/applications') === false && isAdminNavActive('/admin/applications', '/admin/applications-config') === false, 'C2: "Applications" and "Applications Config" are never both lit (the old prefix test lit both)')
  assert(isAdminNavActive('/admin/applications/anything', '/admin/applications') === true, 'C3: a page below an entry still lights it')
  assert(isAdminNavActive('/admin/access', '/admin') === false && isAdminNavActive('/admin', '/admin') === true && isAdminNavActive('/admin/', '/admin') === true, 'C4: the Overview entry (/admin) is lit on /admin only')
  assert(isAdminNavActive('', '/admin') === false && isAdminNavActive(null, '/admin/x') === false && isAdminNavActive('/admin/x', '') === false, 'C5: junk input is simply "not active"')

  const route = readFileSync(new URL('../../app/api/[[...path]]/route.js', import.meta.url), 'utf8')
  const lines = route.split('\n')
  const guardAt = lines.findIndex(l => l === "    if (route.startsWith('/admin/')) {")
  let guardEnd = -1
  for (let i = guardAt + 1; i < lines.length; i++) if (lines[i] === '    }') { guardEnd = i; break }
  const at = lines.findIndex(l => l.includes("route === '/admin/applications/activity'"))
  assert(guardAt > 0 && at > guardAt && at < guardEnd, `C6: the Applications route is inside the one admin guard block (guard lines ${guardAt + 1}-${guardEnd + 1}, route line ${at + 1})`)
  let blockEnd = at + 1
  while (blockEnd < lines.length && lines[blockEnd] !== '      }') blockEnd++
  const block = lines.slice(at, blockEnd + 1).join('\n')
  assert(/method === 'GET'/.test(lines[at]) && /applyActivityReport/.test(block) && !/request\.json\(\)/.test(block) && !/userId/.test(block.replace(/\/\/.*$/gm, '')), 'C7: it answers GET only, reads nothing from a request body, and never hands the caller\'s id to the report')
  assert(lines.filter(l => l.includes("'/admin/applications")).length === 1, 'C8: exactly one admin applications route literal')

  const page = readFileSync(new URL('../../app/(dashboard)/admin/applications/page.jsx', import.meta.url), 'utf8')
  for (const id of ['admin-applications-page', 'applies-refresh', 'applies-error', 'applies-loading', 'applies-empty', 'applies-top-companies', 'applies-top-sources', 'applies-per-day', 'applies-day-row', 'applies-recent', 'applies-recent-row', 'applies-footnote', 'applies-truncated']) {
    assert(page.includes(`data-testid="${id}"`) || page.includes(`testId="${id}"`), `C9: the page has data-testid ${id}`)
  }
  for (const stem of ['applies-tile-', 'applies-count-', 'applies-people-']) {
    assert(page.includes(`data-testid={\`${stem}\${w.key}\`}`), `C9b: the page has a ${stem}<window> id for every window`)
  }
  assert(['24h', '7d', '30d', 'all'].every(k => page.includes(`key: '${k}'`)), 'C9c: the four windows are 24h, 7d, 30d and all (so the ids above are applies-count-24h, -7d, -30d, -all)')
  assert(page.includes("'use client'") && page.includes('/api/admin/applications/activity') && page.includes('getTimezoneOffset'), 'C10: a client page that calls only the one admin route and tells it the browser\'s time zone')
  assert(!/dangerouslySetInnerHTML|innerHTML/.test(page), 'C11: the page renders stored text as text (no raw HTML anywhere)')
  const shell = readFileSync(new URL('../../packages/ui/admin/AdminShell.jsx', import.meta.url), 'utf8')
  assert(/key: 'applications',\s+label: 'Applications'[^\n]*href: '\/admin\/applications'/.test(shell) && /isAdminNavActive\(pathname, item\.href\)/.test(shell), 'C12: the menu names the page and uses the exact-match helper')
  const svc = readFileSync(new URL('../../services/admin/apply-activity.js', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '')
  assert(!/\b(insertOne|insertMany|updateOne|updateMany|deleteOne|deleteMany|bulkWrite|replaceOne|findOneAndUpdate|createIndex|\$out|\$merge)\b/.test(svc), 'C13: the service source has no write, no index creation and no $out/$merge')
  assert(!/process\.env/.test(svc) && !/\bfetch\(/.test(svc), 'C14: it reads no settings and makes no network call')
}

// ============================================================================================================
// D. optional: the same data layer against a REAL MongoDB
// ============================================================================================================
{
  const url = process.env.NCJ_TEST_MONGO_URL || 'mongodb://127.0.0.1:27018'
  const prefix = process.env.NCJ_TEST_DB_PREFIX || 'ncj_applyact_'
  let client = null
  try {
    const { MongoClient } = await import('mongodb')
    client = new MongoClient(url, { serverSelectionTimeoutMS: 2500 })
    await client.connect()
    await client.db('admin').command({ ping: 1 })
  } catch (e) {
    console.log(`SKIP (section D): no MongoDB answered at ${url} (${String(e?.message || e).slice(0, 80)}). The query shapes were NOT checked against a real server.`)
    await client?.close().catch(() => {})
    client = null
  }
  if (client) {
    const name = `${prefix}${randomBytes(4).toString('hex')}`
    try {
      const col = client.db(name).collection('applications')
      const docs = []
      for (let i = 0; i < 40; i++) docs.push({ id: `r${i}`, userId: `user_real${String(i % 7).padStart(2, '0')}XXXXXXXXXXXX`, company: `Company ${i % 9}`, role: `Role ${i}`, job_source: i % 3 === 0 ? 'adzuna' : `direct:greenhouse:co${i % 5}`, job_key: `src:${i}`, stage: 'preparing', job_description: 'd'.repeat(3000), createdAt: iso(i * 23 * HOUR + 1) })
      docs.push({ id: 'm1', userId: 'user_manual00XXXXXXXXXX', company: 'Manual Co', stage: 'saved', job_key: null, createdAt: iso(HOUR) }, { id: 'm2', userId: 'user_manual00XXXXXXXXXX', company: 'Manual Co', stage: 'saved', createdAt: iso(HOUR) })
      await col.insertMany(docs)
      const real = await loadApplyActivity({ db: client.db(name), now: NOW })
      const expect30 = docs.filter(d => typeof d.job_key === 'string' && Date.parse(d.createdAt) >= NOW - 30 * DAY)
      const expectFake = await loadApplyActivity({ db: new FakeDb(new FakeApplications(docs)), now: NOW })
      assert(real.counts.last_30d === expect30.length && real.counts.all_time === 40 && real.distinct_users.all_time === 7, `D1: on a real server: ${real.counts.last_30d} applies in 30 days (expected ${expect30.length}), 40 all time from 7 people; manual rows left out`)
      assert(JSON.stringify({ ...real, generated_at: 0 }) === JSON.stringify({ ...expectFake, generated_at: 0 }), 'D2: the real server and the in-memory stand-in give the identical report (the stand-in is not hiding a difference)')
      const capped = await loadApplyActivity({ db: client.db(name), now: NOW, rowCap: 4 })
      assert(capped.truncated === true && capped.recent.length === 4 && capped.recent[0].role === 'Role 0', 'D3: the row cap on a real server keeps the newest rows and says it truncated')
      const none = await loadApplyActivity({ db: client.db(`${name}_empty`), now: NOW })
      assert(none.counts.all_time === 0 && none.distinct_users.all_time === 0 && none.counts.last_30d === 0, 'D4: an empty collection (database that does not exist yet) is a clean set of zeros, not an error')
    } finally {
      await client.db(name).dropDatabase().catch(() => {})
      await client.close().catch(() => {})
    }
  }
}

console.log(`\n${passed} passed, ${failures} failed`)
if (failures > 0) { console.error(`${failures} assertion(s) failed.`); process.exit(1) }
console.log('All apply-activity assertions passed.')
