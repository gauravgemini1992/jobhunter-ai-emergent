#!/usr/bin/env node
// Resume Intelligence / Job-Specific Optimization phase — STEP I regression
// suite for services/nova/context.engine.js and coach.service.js's
// inferActions().
//
// Before this phase, Nova's context engine already re-fetched the user's
// single latest ATS report on every turn but never surfaced how many
// high-impact fixes were still open on it, and never mentioned the
// score delta versus the previous report even though it already computed
// one (atsGain) — a repo-wide grep confirmed zero existing branches read
// either signal. This suite proves both new, additive fields are computed
// from real data (never fabricated, never shown when the data doesn't
// exist) and that STEP F's job-specific re-score reaches Nova automatically
// — it is persisted through the exact same repos.ats.create() path
// gather() already reads from, so "the latest ATS report" here already
// tracks it with zero new plumbing (verified in tests/resume/resume-
// versioning.mjs and resume-version-linkage.mjs); this file only tests the
// two genuinely new fields.
//
// gather()'s Mongo reads run against a fake in-Mongo-shape harness (same
// pattern as tests/applications/application-tracking.mjs). summarize() and
// inferActions() are pure and need no Mongo at all.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/nova/context-engine.mjs

let failures = 0
function assert(cond, label, detail) {
  if (!cond) { failures++; console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`) }
  else console.log(`ok — ${label}`)
}

// ============== Fake Mongo harness (mirrors tests/applications/application-tracking.mjs) ==============
class FakeCollection {
  constructor(name) { this.name = name; this.docs = [] }
  async createIndex() { return 'idx' }
  _matches(doc, query) {
    return Object.entries(query).every(([k, v]) => {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        if ('$gte' in v) return doc[k] >= v.$gte
        if ('$lte' in v) return doc[k] <= v.$lte
        if ('$in' in v) return v.$in.includes(doc[k])
      }
      return doc[k] === v
    })
  }
  async insertOne(doc) { this.docs.push(doc); return { insertedId: doc.id } }
  async findOne(query) { return this.docs.find(d => this._matches(d, query)) || null }
  async countDocuments(query = {}) { return this.docs.filter(d => this._matches(d, query)).length }
  find(query = {}) {
    let results = this.docs.filter(d => this._matches(d, query))
    const api = {
      sort(spec) { const [[k, dir]] = Object.entries(spec || {}); results = [...results].sort((a, b) => (a[k] > b[k] ? 1 : a[k] < b[k] ? -1 : 0) * (dir < 0 ? -1 : 1)); return api },
      limit(n) { if (n != null) results = results.slice(0, n); return api },
      project() { return api },
      async toArray() { return results.map(d => ({ ...d })) },
    }
    return api
  }
  async updateOne(query, update) {
    const doc = this.docs.find(d => this._matches(d, query))
    if (!doc) return { matchedCount: 0, modifiedCount: 0 }
    Object.assign(doc, update.$set || {})
    return { matchedCount: 1, modifiedCount: 1 }
  }
  async deleteOne(query) { const i = this.docs.findIndex(d => this._matches(d, query)); if (i === -1) return { deletedCount: 0 }; this.docs.splice(i, 1); return { deletedCount: 1 } }
  async deleteMany(query) { const before = this.docs.length; this.docs = this.docs.filter(d => !this._matches(d, query)); return { deletedCount: before - this.docs.length } }
}
class FakeDb {
  constructor() { this.cols = new Map() }
  collection(name) {
    if (!this.cols.has(name)) this.cols.set(name, new FakeCollection(name))
    return this.cols.get(name)
  }
}

process.env.MONGO_URL = 'mongodb://fake-for-nova-context-engine-test/'
global.__jobhunter_mongo__ = { client: null, db: new FakeDb(), indexed: true }

const { repos } = await import('../../repositories/index.js')
const { contextEngine } = await import('../../services/nova/context.engine.js')
const { inferActions } = await import('../../services/nova/coach.service.js')

async function run() {
  // ============== summarize(): pure, no Mongo ==============
  assert(contextEngine.summarize({ ats: { score: 72, high_impact_open: 3 } }).includes('3 high-impact fixes open'), 'item 1a: summarize() mentions the plural high-impact-fix count when > 1')
  const oneOpenSummary = contextEngine.summarize({ ats: { score: 72, high_impact_open: 1 } })
  assert(oneOpenSummary.includes('1 high-impact fix open') && !oneOpenSummary.includes('fixes'), 'item 1b: summarize() uses the singular "fix" for exactly 1', oneOpenSummary)
  assert(!contextEngine.summarize({ ats: { score: 72, high_impact_open: 0 } }).includes('high-impact'), 'item 1c: summarize() never mentions high-impact fixes when the real count is zero')
  assert(!contextEngine.summarize({ ats: { score: 72 } }).includes('high-impact'), 'item 1d: summarize() never fabricates a high-impact count when gather() has none at all')
  assert(contextEngine.summarize({ ats: { score: 80 }, atsGain: 12 }).includes('ATS +12 since last analysis'), 'item 2a: summarize() surfaces a positive recalculated-score delta with an explicit +')
  assert(contextEngine.summarize({ ats: { score: 80 }, atsGain: -5 }).includes('ATS -5 since last analysis'), 'item 2b: summarize() surfaces a negative recalculated-score delta honestly, never hidden')
  assert(!contextEngine.summarize({ ats: { score: 80 }, atsGain: 0 }).includes('since last analysis'), 'item 2c: summarize() says nothing when the score genuinely has not moved')
  assert(!contextEngine.summarize({ ats: { score: 80 } }).includes('since last analysis'), 'item 2d: summarize() never fabricates a delta when there is no previous report to compare against (atsGain is null)')

  // ============== inferActions(): pure, no Mongo ==============
  const withHi = inferActions({ resume: { id: 'r1' }, ats: { id: 'a1', score: 55, high_impact_open: 4 } })
  assert(withHi[0].label.includes('4 high-impact issues') && withHi[0].href === '/ats', 'item 3a: inferActions() names the real open high-impact count instead of the generic nudge when one is known', withHi[0].label)
  const withoutHi = inferActions({ resume: { id: 'r1' }, ats: { id: 'a1', score: 55 } })
  assert(withoutHi[0].label === 'Lift ATS from 55→ 90' && !withoutHi[0].label.includes('high-impact'), 'item 3b: inferActions() falls back to the ORIGINAL generic nudge, byte-for-byte, when gather() has no high-impact count — no regression for existing callers', withoutHi[0].label)
  const oneHi = inferActions({ resume: { id: 'r1' }, ats: { id: 'a1', score: 55, high_impact_open: 1 } })
  assert(oneHi[0].label.includes('1 high-impact issue ') && !oneHi[0].label.includes('issues'), 'item 3c: inferActions() uses the singular "issue" for exactly 1', oneHi[0].label)

  // ============== gather(): real Mongo-shaped read path ==============
  const userId = 'user_stepi_' + Date.now()
  const col = await repos.ats.col()
  await col.insertOne({ id: 'ats_old', userId, resumeId: 'r1', overall_ats_score: 60, createdAt: '2026-01-01T00:00:00.000Z', priority_fixes: [] })
  await col.insertOne({ id: 'ats_new', userId, resumeId: 'r1', overall_ats_score: 78, createdAt: '2026-02-01T00:00:00.000Z', priority_fixes: [{ priority: 'critical' }, { priority: 'high' }, { priority: 'medium' }, { priority: 'low' }] })

  const ctx = await contextEngine.gather(userId, { page: '/ats' })
  assert(ctx.ats?.id === 'ats_new' && ctx.ats.score === 78, 'item 4a: gather() picks the MOST RECENT ats report as current (real sort, not array/insertion order)', JSON.stringify(ctx.ats))
  assert(ctx.ats.high_impact_open === 2, 'item 4b: gather() counts exactly the high+critical priority_fixes on the latest report (2 of 4), never all fixes indiscriminately', String(ctx.ats.high_impact_open))
  assert(ctx.atsGain === 18, 'item 4c: gather() computes atsGain as real arithmetic (78-60), not a guess', String(ctx.atsGain))
  const summary = contextEngine.summarize(ctx)
  assert(summary.includes('2 high-impact fixes open') && summary.includes('ATS +18 since last analysis'), 'item 4d: the full summarize(gather()) pipeline surfaces both new signals end to end, from real seeded data', summary)

  // A user with only ONE ats report ever (no previous to compare) must never get a fabricated gain.
  const soloUserId = 'user_stepi_solo_' + Date.now()
  await col.insertOne({ id: 'ats_solo', userId: soloUserId, resumeId: 'r2', overall_ats_score: 50, createdAt: '2026-02-01T00:00:00.000Z', priority_fixes: [{ priority: 'high' }] })
  const soloCtx = await contextEngine.gather(soloUserId, { page: '/ats' })
  assert(soloCtx.atsGain === null, 'item 5a: with only one ats report ever, atsGain is explicitly null, never a fabricated delta against nothing', String(soloCtx.atsGain))
  assert(soloCtx.ats.high_impact_open === 1, 'item 5b: high_impact_open still works correctly with only one report on file')
  assert(!contextEngine.summarize(soloCtx).includes('since last analysis'), 'item 5c: summarize() correctly omits the delta bit for this solo-report user')

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll nova context-engine (STEP I) assertions passed.')
}

run().catch(e => { console.error('Test run crashed:', e); process.exit(1) })
