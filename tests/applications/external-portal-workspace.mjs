#!/usr/bin/env node
// Sept 2026 — Step 6 (External Career Portal Workspace) functional
// regression suite (spec section 23, items 1-11).
//
// Most of these items are already proven, against the REAL
// applicationsService, by the two existing security suites:
//   tests/security/application-ownership.mjs           — items 1, 2, 11
//   tests/security/external-application-ownership.mjs  — items 3, 4, 5, 6, 7, 8
// Re-asserting them here would be pure duplication, not extra coverage —
// this file exists for the two items neither of those suites touches at
// all: follow-up reminders actually firing off a stage transition (item 9),
// and an application surviving its source job going stale/closed, since it
// stores its own copy of everything rather than a live join (item 10).
//
// Same harness as the two suites above (fake in-memory Mongo, real service).
//
// Run with: node tests/applications/external-portal-workspace.mjs

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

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

process.env.MONGO_URL = 'mongodb://fake-for-external-portal-workspace-test/'
const GLOBAL_KEY = '__jobhunter_mongo__'
const fakeDb = new FakeDb()
fakeDb.collection('applications').uniqueIndexes.push({ fields: ['userId', 'job_key'], sparse: true })
global[GLOBAL_KEY] = { client: null, db: fakeDb, indexed: true }

const { applicationsService } = await import('../../services/applications/applications.service.js')
const { remindersService } = await import('../../services/applications/reminders.service.js')

async function run() {
  // ============== Item 9: follow-up reminders fire from a real launch ==============
  const app = await applicationsService.applyToJob({
    userId: 'user_r',
    job: { source: 'workday', external_id: 'reminder-1', title: 'Data Engineer', company: 'Halo Corp', url: 'https://halo.wd1.myworkdayjobs.com/en-US/careers/job/reminder-1' },
  })
  const appId = app.application.id

  const remindersBefore = await remindersService.list({ applicationId: appId, userId: 'user_r' })
  assert(remindersBefore.length === 0, 'sanity: a freshly-applied application has no reminders yet')

  await applicationsService.launchExternal({ id: appId, userId: 'user_r' })
  const remindersAfterLaunch = await remindersService.list({ applicationId: appId, userId: 'user_r' })
  assert(remindersAfterLaunch.some(r => r.type === 'status_review'), 'item 9a: launching the employer portal auto-creates the "confirm it actually went through" follow-up reminder (DEFAULT_REMINDER_RULES on_stage=application_started)')

  await applicationsService.changeStage({ id: appId, userId: 'user_r', stage: 'applied' })
  const remindersAfterApplied = await remindersService.list({ applicationId: appId, userId: 'user_r' })
  assert(remindersAfterApplied.some(r => r.type === 'recruiter_followup'), 'item 9b: marking Applied auto-creates the recruiter follow-up reminder')

  // A user-set custom follow-up (the Workspace's own "Set reminder" form)
  // works independently of the rule-based ones above.
  const customReminder = await remindersService.create({ applicationId: appId, userId: 'user_r', type: 'personal_reminder', due_at: new Date(Date.now() + 5 * 86400000).toISOString(), message: 'Ping my referral contact.' })
  assert(customReminder.applicationId === appId, 'item 9c: a user-authored custom follow-up reminder attaches to the right application')
  const allReminders = await remindersService.list({ applicationId: appId, userId: 'user_r' })
  assert(allReminders.some(r => r.id === customReminder.id), 'item 9d: the custom reminder shows up alongside the rule-based ones')

  // Reminders are user-scoped exactly like the application itself.
  const crossUserReminders = await remindersService.list({ applicationId: appId, userId: 'user_mallory' })
  assert(crossUserReminders.length === 0, 'item 9e: a different user reading this application\'s reminders sees nothing — reminders are ownership-scoped too')

  // ============== Item 10: application survives the source job going stale ==============
  const staleSource = {
    source: 'greenhouse', external_id: 'stale-1', title: 'Staff Engineer', company: 'Vanished Inc',
    url: 'https://boards.greenhouse.io/vanished/jobs/stale-1', job_description: 'Full original JD text at time of apply.',
  }
  const staleApp = await applicationsService.applyToJob({ userId: 'user_s', job: staleSource })
  const staleAppId = staleApp.application.id

  // Simulate the source job being "gone" (closed/expired/removed from the
  // live jobs collection) — the application record is never re-derived
  // from a live jobs lookup, so this changes nothing about it. There is no
  // "refresh from jobs collection" code path to even call here; the
  // absence of one IS the property being proven.
  const reread = await applicationsService.get(staleAppId, 'user_s')
  assert(reread.company === 'Vanished Inc', 'item 10a: company is the application\'s own stored copy, not a live join')
  assert(reread.role === 'Staff Engineer', 'item 10b: role is the application\'s own stored copy')
  assert(reread.url === staleSource.url, 'item 10c: the application URL survives independently of the source job\'s lifecycle')
  assert(reread.job_description === staleSource.job_description, 'item 10d: the original job description snapshot is preserved on the application, not fetched live')

  const detail = await applicationsService.detail({ id: staleAppId, userId: 'user_s' })
  assert(detail && detail.company === 'Vanished Inc', 'item 10e: the full detail() view (used by the Workspace page) also renders from the stored snapshot, never a live jobs lookup')
  assert(Array.isArray(detail.timeline) && detail.timeline.length > 0, 'item 10f: timeline history is preserved regardless of the source job\'s state')

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll external-portal-workspace assertions passed.')
}

run().catch(e => { console.error('Test run crashed:', e); process.exit(1) })
