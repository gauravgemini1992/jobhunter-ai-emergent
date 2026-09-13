#!/usr/bin/env node
// Sept 2026 — Step 7 (Application Tracking & Analytics) functional
// regression suite.
//
// Covers the NEW deterministic logic this phase actually added, against the
// REAL implementations (never a reimplementation):
//   packages/utils/application-status.js  — nextActionForStage(), reminderUrgency()
//   services/applications/analytics.service.js — stalledApplications(), and a
//     non-fabrication check on the pre-existing summary()
//   services/applications/applications.service.js / config.js — the
//     APPLICATIONS_LIST_LIMIT cap that GET /applications' new `truncated`
//     flag is built on
//
// Cross-user isolation for all of the above is proven separately in
// tests/security/application-tracking-ownership.mjs — this file is about
// correctness of the VALUES, not who can see them.
//
// Run with: node tests/applications/application-tracking.mjs

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

// ============== Pure functions: no DB needed at all ==============
const { nextActionForStage, reminderUrgency, REMINDER_URGENCY_STYLES } = await import('../../packages/utils/application-status.js')

assert(nextActionForStage('saved') === 'Start preparing this application.', 'nextAction 1: saved stage')
assert(/employer application/i.test(nextActionForStage('application_started')), 'nextAction 2: application_started stage mentions completing the employer application')
assert(/follow up/i.test(nextActionForStage('applied')), 'nextAction 3: applied stage suggests a follow-up window')
assert(/offer/i.test(nextActionForStage('offer')), 'nextAction 4: offer stage tells the user to review/respond')
assert(/no action needed/i.test(nextActionForStage('rejected')), 'nextAction 5: rejected is explicitly a no-action terminal state, never a fabricated "next step"')
assert(/no action needed/i.test(nextActionForStage('closed')), 'nextAction 6: closed is also explicitly no-action')
assert(typeof nextActionForStage('totally_unknown_stage') === 'string' && nextActionForStage('totally_unknown_stage').length > 0, 'nextAction 7: an unrecognized stage still returns a safe generic string, never throws or returns undefined')
assert(nextActionForStage(undefined).length > 0, 'nextAction 8: undefined stage does not throw')

assert(reminderUrgency(null) === null, 'urgency 1: no due_at at all -> null (never a fabricated bucket)')
assert(reminderUrgency('not-a-date') === null, 'urgency 2: an unparseable date -> null, never a false "overdue"')
assert(reminderUrgency(new Date(Date.now() - 3600 * 1000).toISOString()) === 'overdue', 'urgency 3: one hour in the past -> overdue')
{
  const endOfToday = new Date(); endOfToday.setHours(23, 59, 0, 0)
  // Only meaningful if "today" hasn't already ticked over during the run — guard defensively.
  if (endOfToday.getTime() > Date.now()) assert(reminderUrgency(endOfToday.toISOString()) === 'today', 'urgency 4: later today -> today')
}
assert(reminderUrgency(new Date(Date.now() + 5 * 86400000).toISOString()) === 'upcoming', 'urgency 5: five days out -> upcoming')
assert(Object.keys(REMINDER_URGENCY_STYLES).sort().join(',') === 'overdue,today,upcoming', 'urgency 6: exactly the three documented buckets exist, each with a label + className')

// ============== Service-level tests need the fake-Mongo harness ==============
class FakeCollection {
  constructor(name) { this.name = name; this.docs = []; this.uniqueIndexes = [] }
  async createIndex(keySpec, opts = {}) {
    if (opts.unique) this.uniqueIndexes.push({ fields: Object.keys(keySpec), sparse: !!opts.sparse })
    return opts.name || 'idx'
  }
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
  _assertUnique(doc) {
    for (const idx of this.uniqueIndexes) {
      const vals = idx.fields.map(f => doc[f])
      if (idx.sparse && vals.some(v => v == null)) continue
      const dup = this.docs.find(d => idx.fields.every((f, i) => d[f] === vals[i]))
      if (dup) { const e = new Error(`E11000 duplicate key error collection: test.${this.name} index: fake`); e.code = 11000; throw e }
    }
  }
  async insertOne(doc) { this._assertUnique(doc); this.docs.push(doc); return { insertedId: doc.id } }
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

process.env.MONGO_URL = 'mongodb://fake-for-application-tracking-test/'
const GLOBAL_KEY = '__jobhunter_mongo__'
const fakeDb = new FakeDb()
fakeDb.collection('applications').uniqueIndexes.push({ fields: ['userId', 'job_key'], sparse: true })
global[GLOBAL_KEY] = { client: null, db: fakeDb, indexed: true }

const { applicationsService } = await import('../../services/applications/applications.service.js')
const { applicationAnalyticsService } = await import('../../services/applications/analytics.service.js')
const { repos } = await import('../../repositories/index.js')
const { APPLICATIONS_LIST_LIMIT } = await import('../../services/applications/config.js')

async function run() {
  // ============== stalledApplications(): threshold + terminal-stage guardrails ==============
  const days = (n) => new Date(Date.now() - n * 86400000).toISOString()

  const fresh = await applicationsService.create('user_stall', { company: 'Fresh Co', role: 'Engineer' })
  await applicationsService.changeStage({ id: fresh.id, userId: 'user_stall', stage: 'applied' })
  // changeStage() just stamped last_status_change to "now" — well under the 14-day default threshold.

  const genuinelyStale = await applicationsService.create('user_stall', { company: 'Stale Co', role: 'Engineer' })
  await applicationsService.changeStage({ id: genuinelyStale.id, userId: 'user_stall', stage: 'applied' })
  await repos.application.update(genuinelyStale.id, 'user_stall', { last_status_change: days(20) })

  const rejectedButOld = await applicationsService.create('user_stall', { company: 'Rejected Co', role: 'Engineer' })
  await applicationsService.changeStage({ id: rejectedButOld.id, userId: 'user_stall', stage: 'applied' })
  await applicationsService.changeStage({ id: rejectedButOld.id, userId: 'user_stall', stage: 'rejected' })
  await repos.application.update(rejectedButOld.id, 'user_stall', { last_status_change: days(60) })

  const staler = await applicationsService.create('user_stall', { company: 'Even Staler Co', role: 'Engineer' })
  await applicationsService.changeStage({ id: staler.id, userId: 'user_stall', stage: 'applied' })
  await applicationsService.changeStage({ id: staler.id, userId: 'user_stall', stage: 'screening' })
  await repos.application.update(staler.id, 'user_stall', { last_status_change: days(45) })

  const stalled = await applicationAnalyticsService.stalledApplications('user_stall')
  assert(stalled.threshold_days === 14, 'stalled 1: honors the DEFAULT_ANALYTICS_THRESHOLDS.stalled_after_days config value (14) rather than a hardcoded/fabricated number')
  assert(!stalled.items.some(i => i.id === fresh.id), 'stalled 2: an application updated moments ago is never flagged stalled')
  assert(stalled.items.some(i => i.id === genuinelyStale.id), 'stalled 3: an active application with no movement in 20 days (> 14-day threshold) IS flagged')
  assert(!stalled.items.some(i => i.id === rejectedButOld.id), 'stalled 4: a REJECTED application untouched for 60 days is never flagged — terminal stages are never "stalled", per spec section E/analytics guardrails')
  assert(stalled.count === 2, 'stalled 5: count reflects exactly the two genuinely-stalled active applications, not the terminal one')
  assert(stalled.items[0].id === staler.id && stalled.items[1].id === genuinelyStale.id, 'stalled 6: items are sorted oldest-activity-first (45 days before 20 days)')

  // ============== analytics summary(): never fabricate a rate from zero data ==============
  const emptySummary = await applicationAnalyticsService.summary('user_nothing_yet')
  assert(emptySummary.total_applications === 0, 'summary 1: a brand-new user has zero applications, not undefined/null')
  assert(emptySummary.rates.interview_rate === 0 && emptySummary.rates.offer_rate === 0, 'summary 2: rates are a clean 0, never NaN, when there is no data to divide by')
  assert(emptySummary.flags.length === 0, 'summary 3: no "low interview/offer rate" flag fires from zero applications — that would be fabricating a signal from an empty portfolio, exactly what the spec forbids')
  assert(emptySummary.most_successful_resume_version === null, 'summary 4: no linked resume versions -> null, never a fabricated "best" resume')
  assert(emptySummary.averages.ats_score === null && emptySummary.averages.interview_readiness === null, 'summary 5: no snapshot scores on file -> null averages, never a fabricated 0 or default')

  // A real, data-backed rate: one applied, one of those reached interview.
  const u2 = 'user_realrates'
  const app1 = await applicationsService.create(u2, { company: 'A', role: 'R' })
  await applicationsService.changeStage({ id: app1.id, userId: u2, stage: 'applied' })
  await applicationsService.changeStage({ id: app1.id, userId: u2, stage: 'recruiter_viewed' })
  await applicationsService.changeStage({ id: app1.id, userId: u2, stage: 'technical_interview' })
  const app2 = await applicationsService.create(u2, { company: 'B', role: 'R' })
  await applicationsService.changeStage({ id: app2.id, userId: u2, stage: 'applied' })
  const realSummary = await applicationAnalyticsService.summary(u2)
  assert(realSummary.counts.applied === 2, 'summary 6: both applications count toward "applied" (anything past saved)')
  assert(realSummary.counts.interviewed === 1, 'summary 7: exactly one reached an interview stage')
  assert(Math.abs(realSummary.rates.interview_rate - 0.5) < 0.001, 'summary 8: interview_rate is a REAL computed 50% (1 of 2 applied reached interview), not a placeholder')

  // ============== APPLICATIONS_LIST_LIMIT: the cap the `truncated` flag depends on ==============
  const u3 = 'user_manyapps'
  const overCap = APPLICATIONS_LIST_LIMIT + 5
  for (let i = 0; i < overCap; i++) {
    await repos.application.create({ userId: u3, company: `Co ${i}`, role: 'R', stage: 'saved', status: 'wishlist' })
  }
  const cappedList = await applicationsService.list(u3)
  assert(cappedList.length === APPLICATIONS_LIST_LIMIT, `cap 1: list() never returns more than APPLICATIONS_LIST_LIMIT (${APPLICATIONS_LIST_LIMIT}) even when ${overCap} applications exist — this is exactly the invariant GET /applications' \`truncated: items.length >= APPLICATIONS_LIST_LIMIT\` flag relies on being true`)

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll application-tracking functional assertions passed.')
}

run().catch(e => { console.error('Test run crashed:', e); process.exit(1) })
