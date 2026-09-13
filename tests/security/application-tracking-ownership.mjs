#!/usr/bin/env node
// Sept 2026 — Step 7 (Application Tracking & Analytics) security regression
// suite.
//
// Same harness as tests/security/application-ownership.mjs and
// external-application-ownership.mjs — a fake in-memory Mongo injected via
// the real process-global cache repositories/mongo/mongo.client.js itself
// uses, exercising the REAL services, never a reimplementation. Additive
// only: does not re-prove basic ownership scoping on get/changeStage/link/
// addNote/remove (application-ownership.mjs) or launchExternal/URL-safety/
// mass-assignment on the generic PATCH (external-application-ownership.mjs).
//
// This suite closes the SPECIFIC gap the Step 7 audit found: every tracking/
// analytics surface added or newly wired up this phase had zero dedicated
// cross-user test coverage, even though most of it is old code
// (applicationAnalyticsService.summary(), timelineService.list(),
// remindersService.due(), applicationsService.byStage() all predate Step 7).
// "Never tested" is still a real gap per the Step 7 directive's security
// section, independent of who wrote the code under test.
//
// Properties proven:
//   T) GET /applications/:id/timeline — timelineService.list() is not
//      itself an ownership check (it has no application-lookup step at
//      all); it is safe ONLY because every timeline row's userId is the
//      TRUE recorder, itself set exclusively by callers that already
//      ownership-checked (changeStage/link/addNote/launchExternal all
//      throw APP_NOT_FOUND before ever calling timelineService.record()).
//      This test locks that invariant in as a regression guard: a
//      different user querying the SAME applicationId gets zero events,
//      never the real owner's timeline.
//   R) GET /applications/reminders/due — remindersService.due() is scoped
//      by userId at the query level; a different user's due-soon/overdue
//      reminders never appear in another user's due() results, regardless
//      of how close together the due dates are.
//   S) GET /applications/analytics — applicationAnalyticsService.summary()
//      computed independently and correctly per user from the SAME
//      underlying collection — not just "empty for a stranger" but the
//      right counts/rates for each real owner.
//   ST) GET /applications/analytics/stalled (new Step 7 route) —
//      stalledApplications() never mixes users' stalled items, counts, or
//      thresholds.
//   B) GET /applications/by-stage — byStage() grouping never leaks another
//      user's applications into any stage bucket.
//   D) detail() (backing GET /applications/:id, which is what actually
//      exposes notes/timeline/reminders/documents together) — a different
//      user gets null, not a partially-redacted record. Distinct from
//      application-ownership.mjs's A3/A4 which only exercise get(), never
//      detail() itself.
//   X) DELETE /applications/:id/reminders/:reminderId (the Step 7 Workspace
//      "Dismiss" button's backing route) — a different user's dismiss
//      attempt reports false and the real reminder is untouched.
//
// Run with: node tests/security/application-tracking-ownership.mjs

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

// ---- Minimal in-memory Mongo fake — identical shape to the sibling suites ----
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

process.env.MONGO_URL = 'mongodb://fake-for-application-tracking-ownership-test/'
const GLOBAL_KEY = '__jobhunter_mongo__'
const fakeDb = new FakeDb()
fakeDb.collection('applications').uniqueIndexes.push({ fields: ['userId', 'job_key'], sparse: true })
global[GLOBAL_KEY] = { client: null, db: fakeDb, indexed: true }

const { applicationsService } = await import('../../services/applications/applications.service.js')
const { applicationAnalyticsService } = await import('../../services/applications/analytics.service.js')
const { timelineService } = await import('../../services/applications/timeline.service.js')
const { remindersService } = await import('../../services/applications/reminders.service.js')

async function run() {
  // ---- Fixture: two users, each with their own real applications ----
  const a1 = await applicationsService.create('user_alice', { company: 'Acme', role: 'Backend Engineer' })
  const a2 = await applicationsService.create('user_alice', { company: 'Nimbus', role: 'SRE' })
  await applicationsService.changeStage({ id: a2.id, userId: 'user_alice', stage: 'applied' })
  const b1 = await applicationsService.create('user_bob', { company: 'Globex', role: 'Frontend Engineer' })
  await applicationsService.changeStage({ id: b1.id, userId: 'user_bob', stage: 'preparing' })
  await applicationsService.changeStage({ id: b1.id, userId: 'user_bob', stage: 'application_started' })
  await applicationsService.changeStage({ id: b1.id, userId: 'user_bob', stage: 'applied' })

  // ============== T: timeline cross-user isolation ==============
  await applicationsService.addNote({ id: a1.id, userId: 'user_alice', note: 'Alice private note' })
  const aliceTimeline = await timelineService.list({ applicationId: a1.id, userId: 'user_alice' })
  assert(aliceTimeline.length > 0, 'sanity: alice sees her own timeline events for her own application')

  const bobReadsAliceTimeline = await timelineService.list({ applicationId: a1.id, userId: 'user_bob' })
  assert(bobReadsAliceTimeline.length === 0, 'T1: a different user querying the SAME applicationId for /timeline gets zero events, never alice\'s real timeline')

  // ============== R: reminders/due cross-user isolation ==============
  // NOTE: alice's a2 and bob's b1 fixtures above already moved through
  // 'applied' (and b1 through 'application_started' too), which auto-creates
  // real rule-based reminders due 24h/7d out (DEFAULT_REMINDER_RULES) — that
  // is correct, pre-existing product behavior, not a bug. A tight 2h
  // `before` window keeps this assertion about the manually-created "soon"
  // reminder precise without being tripped up by those legitimate extras.
  const soon = new Date(Date.now() + 3600 * 1000).toISOString() // 1h from now — "due soon" for either user
  const dueWindow = new Date(Date.now() + 2 * 3600 * 1000).toISOString() // 2h out — excludes the 24h/7d rule-based reminders
  await remindersService.create({ applicationId: a1.id, userId: 'user_alice', type: 'personal_reminder', due_at: soon, message: 'Alice follow-up' })
  await remindersService.create({ applicationId: b1.id, userId: 'user_bob', type: 'personal_reminder', due_at: soon, message: 'Bob follow-up' })

  const aliceDue = await remindersService.due({ userId: 'user_alice', before: dueWindow })
  assert(aliceDue.length === 1 && aliceDue[0].message === 'Alice follow-up', 'R1: alice\'s /reminders/due shows exactly her own soon-due reminder within the 2h window')
  assert(!aliceDue.some(r => r.message === 'Bob follow-up'), 'R2: alice\'s /reminders/due never includes bob\'s reminder, even with an identical due date')

  const bobDue = await remindersService.due({ userId: 'user_bob', before: dueWindow })
  assert(bobDue.length === 1 && bobDue[0].message === 'Bob follow-up', 'R3: bob\'s /reminders/due shows exactly his own soon-due reminder, symmetric to R1')

  // ============== X: reminder Dismiss (DELETE) cross-user denial ==============
  const bobReminderId = bobDue[0].id
  const aliceDismissesBobs = await remindersService.remove({ id: bobReminderId, userId: 'user_alice' })
  assert(aliceDismissesBobs === false, 'X1: alice attempting to dismiss bob\'s reminder id reports false — nothing deleted')
  const bobReminderStillThere = await remindersService.list({ applicationId: b1.id, userId: 'user_bob' })
  assert(bobReminderStillThere.some(r => r.id === bobReminderId), 'X2: bob\'s reminder still exists after alice\'s forged-id dismiss attempt')
  const bobDismissesOwn = await remindersService.remove({ id: bobReminderId, userId: 'user_bob' })
  assert(bobDismissesOwn === true, 'X3: bob dismissing his OWN reminder (the legitimate case) succeeds')

  // ============== S: analytics summary — correct AND isolated per user ==============
  const aliceSummary = await applicationAnalyticsService.summary('user_alice')
  assert(aliceSummary.total_applications === 2, 'S1: alice\'s analytics summary counts exactly her 2 applications, never bob\'s')
  assert((aliceSummary.by_stage.applied || 0) === 1 && (aliceSummary.by_stage.saved || 0) === 1, 'S2: alice\'s by_stage breakdown matches her real stage distribution (1 saved, 1 applied)')

  const bobSummary = await applicationAnalyticsService.summary('user_bob')
  assert(bobSummary.total_applications === 1, 'S3: bob\'s analytics summary counts exactly his 1 application, never alice\'s — the two users\' totals are independently correct, not just mutually silent')
  assert((bobSummary.by_stage.applied || 0) === 1, 'S4: bob\'s by_stage breakdown reflects his own application_started -> applied progression')

  // ============== ST: stalled-applications isolation (new Step 7 surface) ==============
  const veryOld = new Date(Date.now() - 40 * 86400000).toISOString()
  const staleApp = await applicationsService.create('user_alice', { company: 'Stale Co', role: 'Old Role' })
  await applicationsService.changeStage({ id: staleApp.id, userId: 'user_alice', stage: 'applied' })
  // Backdate last_status_change directly at the repo layer to simulate a genuinely stale application
  // (changeStage() always stamps "now", so this is the only way to get an old timestamp in a fast-running test).
  await (await import('../../repositories/index.js')).repos.application.update(staleApp.id, 'user_alice', { last_status_change: veryOld })

  const aliceStalled = await applicationAnalyticsService.stalledApplications('user_alice')
  assert(aliceStalled.count === 1 && aliceStalled.items[0].id === staleApp.id, 'ST1: alice\'s stalled-applications list finds exactly her genuinely-stale application')

  const bobStalled = await applicationAnalyticsService.stalledApplications('user_bob')
  assert(bobStalled.count === 0, 'ST2: bob\'s stalled-applications list is empty — alice\'s stale application never leaks across the user boundary')

  // ============== B: by-stage grouping isolation ==============
  const aliceByStage = await applicationsService.byStage('user_alice')
  const allAliceGrouped = Object.values(aliceByStage).flat()
  assert(allAliceGrouped.every(x => x.userId === 'user_alice'), 'B1: every application in every one of alice\'s stage buckets actually belongs to alice')
  assert(!allAliceGrouped.some(x => x.id === b1.id), 'B2: bob\'s application never appears in any of alice\'s /by-stage buckets')

  const bobByStage = await applicationsService.byStage('user_bob')
  const allBobGrouped = Object.values(bobByStage).flat()
  assert(allBobGrouped.length === 1 && allBobGrouped[0].id === b1.id, 'B3: bob\'s /by-stage view contains exactly his own single application')

  // ============== D: detail() cross-user denial (GET /applications/:id) ==============
  const aliceDetail = await applicationsService.detail({ id: a1.id, userId: 'user_alice' })
  assert(aliceDetail && aliceDetail.timeline.length > 0 && Array.isArray(aliceDetail.reminders), 'sanity: alice\'s own detail() view includes her real timeline/reminders')

  const bobReadsAliceDetail = await applicationsService.detail({ id: a1.id, userId: 'user_bob' })
  assert(bobReadsAliceDetail === null, 'D1: a different user calling detail() on alice\'s application id gets null — no partial record, no leaked notes/timeline/reminders')

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll application-tracking-ownership assertions passed.')
}

run().catch(e => { console.error('Test run crashed:', e); process.exit(1) })
