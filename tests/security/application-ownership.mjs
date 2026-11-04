#!/usr/bin/env node
// Sept 2026 — Step 5 (Application Command Center) security + correctness
// regression suite.
//
// Exercises the REAL applicationsService (never a reimplementation) against
// a fake in-memory Mongo, injected via the exact same process-global cache
// repositories/mongo/mongo.client.js itself uses — the same technique
// tests/security/admin-authorization.mjs already established for this
// codebase. The fake DB simulates real MongoDB semantics for the one thing
// that matters most here: a unique index throws E11000 on a colliding
// insert, like the real `uniq_userId_jobKey_str` index (unique on
// {userId, job_key}, PARTIAL on job_key being a string; Release 17,
// repositories/mongo/applications-indexes.js / scripts/migration/lib/index-plan.mjs).
// The fake mirrors the INTENDED behaviour only. What a real server does with
// this index (including how the original unique+sparse index wrongly rejected
// a user's second application without a job_key) is proven against a real
// MongoDB in tests/applications/applications-job-key-index.mjs.
//
// Properties proven:
//   A) ownership scoping — a second user gets null/APP_NOT_FOUND for every
//      read AND every mutation on someone else's application, with the
//      IDENTICAL error whether the id doesn't exist at all or belongs to
//      another user (no existence leak) — mirrors the house pattern
//      documented in services/interview/recording.service.js.
//   B) duplicate protection (applyToJob) — clicking Apply twice on the same
//      job reopens the SAME application, never forks a second one.
//   C) duplicate protection is PER-USER — two different users applying to
//      the identical job (same job_key) each get their OWN application; the
//      unique index is {userId, job_key}, never job_key alone.
//   D) the unique index itself is real, not just a pre-check — a raw
//      duplicate insert at the repository layer throws E11000, which is
//      exactly what applyToJob()'s race-recovery catch block is written to
//      detect.
//   E) stage-transition validation still applies to the new stages, and the
//      new applied_at/application_started_at timestamps are set at most
//      once each ("first arrival wins"), never overwritten by re-entering a
//      stage.
//   F) the resume-score snapshot (resume_score_before/after) records a
//      baseline once and keeps refreshing "after" on every subsequent link.
//   G) mass-assignment resistance — attacker-supplied userId/id fields
//      anywhere in a create()/applyToJob() payload have zero effect; the
//      server-derived userId always wins.
//   H) legacyJobKey() — the pure job-identity function jobs.service.js and
//      applications.service.js both rely on to agree on the same key.
//
// Run with: node tests/security/application-ownership.mjs

let failures = 0
function assert(cond, label) {
  if (!cond) { failures++; console.error(`FAIL: ${label}`) }
  else console.log(`ok — ${label}`)
}

// ---- Minimal in-memory Mongo fake with real unique-index semantics ----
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
      if (idx.sparse && vals.some(v => v == null)) continue // stands in for the partial filter: a doc without a job_key is not in the index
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

process.env.MONGO_URL = 'mongodb://fake-for-application-ownership-test/'
const GLOBAL_KEY = '__jobhunter_mongo__'
const fakeDb = new FakeDb()
// Mirrors the real uniq_userId_jobKey_str index (applications-indexes.js /
// scripts/migration/lib/index-plan.mjs) — set up by hand since `indexed:
// true` below deliberately skips the real fire-and-forget ensureIndexes().
fakeDb.collection('applications').uniqueIndexes.push({ fields: ['userId', 'job_key'], sparse: true })
global[GLOBAL_KEY] = { client: null, db: fakeDb, indexed: true }

const { applicationsService } = await import('../../services/applications/applications.service.js')
const { repos } = await import('../../repositories/index.js')
const { legacyJobKey } = await import('../../services/jobs/sources/canonical-job.js')

async function run() {
  // ============== H: legacyJobKey() — pure function, no DB ==============
  assert(legacyJobKey({ source: 'Greenhouse', external_id: '123' }) === 'greenhouse:123', 'H1: source is lowercased in the key')
  assert(legacyJobKey({ source: 'greenhouse', external_id: 'ABC' }) === 'greenhouse:abc', 'H2: external_id is lowercased too (case-insensitive identity)')
  assert(legacyJobKey({ source: 'x', source_job_id: '9' }) === 'x:9', 'H3: falls back to source_job_id when external_id is absent (canonical-shaped input)')
  assert(legacyJobKey({ external_id: '1' }) === null, 'H4: no source at all -> null, never throws')
  assert(legacyJobKey({ source: 'x' }) === null, 'H5: no id at all -> null, never throws')
  assert(legacyJobKey({}) === null, 'H6: empty object -> null')

  // ============== A: ownership scoping ==============
  const created = await applicationsService.create('user_a', { company: 'Acme', role: 'Engineer' })
  assert(created.userId === 'user_a', 'A1: sanity — created application belongs to user_a')

  const ownGet = await applicationsService.get(created.id, 'user_a')
  assert(ownGet && ownGet.id === created.id, 'A2: the owner can read their own application')

  const crossGet = await applicationsService.get(created.id, 'user_b')
  assert(crossGet === null, 'A3: a DIFFERENT user reading the SAME id gets null, not the record')

  const bogusGet = await applicationsService.get('does-not-exist', 'user_a')
  assert(bogusGet === null, 'A4: a genuinely nonexistent id also gets null — same shape as A3, no existence leak between "not yours" and "does not exist"')

  let crossStageErr = null
  try { await applicationsService.changeStage({ id: created.id, userId: 'user_b', stage: 'applied' }) } catch (e) { crossStageErr = e }
  assert(crossStageErr?.code === 'APP_NOT_FOUND', 'A5: changeStage() from a different user is denied with APP_NOT_FOUND')

  let crossLinkErr = null
  try { await applicationsService.link({ id: created.id, userId: 'user_b', links: { resumeId: 'r1' } }) } catch (e) { crossLinkErr = e }
  assert(crossLinkErr?.code === 'APP_NOT_FOUND', 'A6: link() from a different user is denied with the SAME APP_NOT_FOUND code as a real 404')

  let crossNoteErr = null
  try { await applicationsService.addNote({ id: created.id, userId: 'user_b', note: 'sneaky' }) } catch (e) { crossNoteErr = e }
  assert(crossNoteErr?.code === 'APP_NOT_FOUND', 'A7: addNote() from a different user is denied')

  const crossRemove = await applicationsService.remove(created.id, 'user_b')
  assert(crossRemove === false, 'A8: remove() from a different user reports false (nothing deleted) — the real record is untouched')
  assert((await applicationsService.get(created.id, 'user_a')) !== null, 'A9: the real owner\'s application still exists after the attempted cross-user delete')

  // ============== B/C/D: duplicate protection ==============
  const jobA = { source: 'greenhouse', external_id: 'job-42', title: 'Backend Engineer', company: 'Nimbus', url: 'https://nimbus.example/careers/42' }

  const apply1 = await applicationsService.applyToJob({ userId: 'user_a', job: jobA })
  assert(apply1.created === true, 'B1: first Apply on a job creates a new application')
  assert(apply1.application.stage === 'preparing', "B2: a freshly-applied application starts in the honest 'preparing' stage, never 'applied'")

  const apply2 = await applicationsService.applyToJob({ userId: 'user_a', job: jobA })
  assert(apply2.created === false, 'B3: a second Apply click on the SAME job for the SAME user reopens, does not create')
  assert(apply2.application.id === apply1.application.id, 'B4: the reopened application is the exact same record, not a lookalike duplicate')

  const listA = await applicationsService.list('user_a')
  assert(listA.filter(a => a.job_key === legacyJobKey(jobA)).length === 1, 'B5: exactly one application exists for this job_key after two Apply clicks — no silent fork')

  const applyUserB = await applicationsService.applyToJob({ userId: 'user_b', job: jobA })
  assert(applyUserB.created === true, 'C1: a DIFFERENT user applying to the identical job gets their OWN new application, not blocked by user_a\'s')
  assert(applyUserB.application.id !== apply1.application.id, 'C2: user_b\'s application id is genuinely different from user_a\'s for the same job')
  assert(applyUserB.application.userId === 'user_b', 'C3: user_b\'s application is actually owned by user_b')

  let dupInsertErr = null
  try {
    // D: prove the index itself is real, not merely applyToJob()'s own
    // pre-check — a second RAW repository-level insert with the same
    // {userId, job_key} (bypassing the service's find-first guard entirely)
    // must be rejected by the fake unique index exactly as real MongoDB
    // would reject it. This is the exact failure mode applyToJob()'s
    // `e.code === 11000` catch block exists to recover from.
    await repos.application.create({ userId: 'user_a', company: 'Dup Co', job_key: legacyJobKey(jobA) })
  } catch (e) { dupInsertErr = e }
  assert(dupInsertErr?.code === 11000, 'D1: a raw duplicate {userId,job_key} insert throws E11000 at the repository layer')

  const noKeyJob = { title: 'No identity job' } // no source/external_id — manual/legacy shape
  const applyNoKey1 = await applicationsService.applyToJob({ userId: 'user_a', job: noKeyJob })
  const applyNoKey2 = await applicationsService.applyToJob({ userId: 'user_a', job: noKeyJob })
  assert(applyNoKey1.created === true && applyNoKey2.created === true, 'D2: jobs with no resolvable job_key are never deduped against each other (the partial index leaves them out, by design) — each Apply call creates its own record rather than incorrectly blocking on a shared null key')

  // ============== E: stage transitions + timestamp stamping ==============
  let badTransitionErr = null
  try { await applicationsService.changeStage({ id: apply1.application.id, userId: 'user_a', stage: 'accepted' }) } catch (e) { badTransitionErr = e }
  assert(badTransitionErr?.code === 'TRANSITION_NOT_ALLOWED', "E1: 'preparing' -> 'accepted' is rejected — the new stages are still governed by the real transition matrix, not a free-for-all")

  const started = await applicationsService.changeStage({ id: apply1.application.id, userId: 'user_a', stage: 'application_started' })
  assert(!!started.application_started_at, 'E2: entering application_started stamps application_started_at')
  assert(!started.applied_at, 'E3: application_started_at is NOT accompanied by a fabricated applied_at — opening the portal is honestly not the same as applying')

  const startedAgain = await applicationsService.changeStage({ id: apply1.application.id, userId: 'user_a', stage: 'application_started' })
  assert(startedAgain.application_started_at === started.application_started_at, 'E4: re-entering the same stage never overwrites the original timestamp ("first arrival wins")')

  const applied = await applicationsService.changeStage({ id: apply1.application.id, userId: 'user_a', stage: 'applied' })
  assert(!!applied.applied_at, 'E5: explicitly confirming Applied stamps applied_at')
  assert(applied.application_started_at === started.application_started_at, 'E6: applied_at arriving later does not disturb the earlier application_started_at — both timestamps coexist honestly')

  // ============== F: resume-score snapshot ==============
  const atsReport1 = await repos.ats.create({ userId: 'user_a', resumeId: 'resume-1', overall_ats_score: 72 })
  const linked1 = await applicationsService.link({ id: apply1.application.id, userId: 'user_a', links: { resumeId: 'resume-1', atsReportId: atsReport1.id } })
  assert(linked1.resume_score_before === 72, 'F1: the FIRST link with a real score sets resume_score_before')
  assert(linked1.resume_score_after === 72, 'F2: the first link also sets resume_score_after to the same value')

  const atsReport2 = await repos.ats.create({ userId: 'user_a', resumeId: 'resume-1', overall_ats_score: 85 })
  const linked2 = await applicationsService.link({ id: apply1.application.id, userId: 'user_a', links: { atsReportId: atsReport2.id } })
  assert(linked2.resume_score_before === 72, 'F3: resume_score_before stays at the ORIGINAL baseline after a second link — it is a baseline, not a rolling value')
  assert(linked2.resume_score_after === 85, 'F4: resume_score_after refreshes to the latest score on every subsequent link')

  // ============== G: mass-assignment resistance ==============
  const forged = await applicationsService.create('user_a', { company: 'Forge Co', userId: 'user_b', id: 'forged-id-123', createdAt: '2000-01-01' })
  assert(forged.userId === 'user_a', 'G1: create() ignores an attacker-supplied userId inside the data payload — server-derived userId always wins')
  assert(forged.id !== 'forged-id-123', 'G2: create() ignores an attacker-supplied id — a fresh server-generated id is used instead')

  const forgedApply = await applicationsService.applyToJob({ userId: 'user_a', job: { source: 'x', external_id: 'forge-1', userId: 'user_b', id: 'forged-id-456' } })
  assert(forgedApply.application.userId === 'user_a', 'G3: applyToJob() also ignores an attacker-supplied userId hidden inside the job object')
  assert(forgedApply.application.id !== 'forged-id-456', 'G4: applyToJob() also ignores an attacker-supplied id hidden inside the job object')

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll application-ownership assertions passed.')
}

run().catch(e => { console.error('Test run crashed:', e); process.exit(1) })
