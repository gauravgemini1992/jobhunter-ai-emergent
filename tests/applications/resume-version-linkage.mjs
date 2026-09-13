#!/usr/bin/env node
// Resume Intelligence / Job-Specific Optimization phase — STEP G regression
// suite.
//
// applications.service.js's link() has, since v3.1.7, had defensive
// handling that specifically anticipates a `resumeVersionId` key (it
// special-cases it for timeline-event emission right alongside `resumeId`)
// — but grep across tests/ and scripts/ turns up zero prior uses of
// `resumeVersionId` anywhere: that code path had never actually been
// exercised by a real caller until /ats's new "Use This Resume For
// Application" action (STEP G) started sending it for real. This suite
// proves the FULL chain end-to-end against real services — a real accepted
// version (STEP F's versionsService), a real job-specific variant
// (STEP F's variantService.finalizeVersionAsResume), a real re-score
// (atsService.analyze), then the real applicationsService.link() call with
// exactly the shape the UI now sends — rather than only asserting link()
// works with fabricated ids in isolation.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/applications/resume-version-linkage.mjs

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

process.env.MONGO_URL = 'mongodb://fake-for-resume-version-linkage-test/'
global.__jobhunter_mongo__ = { client: null, db: new FakeDb(), indexed: true }

const { repos } = await import('../../repositories/index.js')
const { versionsService } = await import('../../services/resume/versions.service.js')
const { variantService } = await import('../../services/resume/variant.service.js')
const { applicationsService } = await import('../../services/applications/applications.service.js')
const { timelineService } = await import('../../services/applications/timeline.service.js')

const JD_TEXT = `Senior Backend Engineer\nRequired: 5+ years backend, Python, AWS, Kafka.`

async function run() {
  const userId = 'user_stepg_' + Date.now()

  // ---- STEP F setup: a real accepted version -> a real job-specific variant + re-score ----
  const master = await repos.resume.create({ userId, file_name: 'master.pdf', job_title: 'Backend Engineer', resume_text: 'ORIGINAL MASTER TEXT.' })
  const acceptedText = 'Backend Engineer with 6 years building high-throughput payment systems using Python, AWS, and Kafka.'
  const version = await versionsService.record({ userId, resumeId: master.id, kind: 'rewrite', source: 'ai', resume_text: acceptedText, status: 'accepted' })
  const { variant, rescore } = await variantService.finalizeVersionAsResume({ userId, resumeId: master.id, versionId: version.id, jobDescription: JD_TEXT, jobTitle: 'Senior Backend Engineer' })
  assert(!!variant?.id && variant.id !== master.id, 'setup: STEP F produced a real, independent job-specific variant')
  assert(!!rescore?.id && !rescore.error && typeof rescore.overall_ats_score === 'number', 'setup: STEP F\'s re-score against the real deterministic engine succeeded (matches tests/resume/resume-versioning.mjs item 9a — no AI credentials needed)', JSON.stringify(rescore))

  // ---- The application this optimization is for ----
  const app = await applicationsService.create(userId, { company: 'Acme', role: 'Senior Backend Engineer' })

  // ---- STEP G: link exactly the shape /ats's useForApplication() now sends ----
  const linked = await applicationsService.link({ id: app.id, userId, links: { resumeId: variant.id, resumeVersionId: version.id, atsReportId: rescore.id } })

  assert(linked.links.resumeId === variant.id, 'item 1: the application stores the JOB-SPECIFIC variant id, not the master resume id', linked.links.resumeId)
  assert(linked.links.resumeVersionId === version.id, 'item 2: the application separately stores the source resumeVersionId — the pre-existing (but until now unexercised) resumeVersionId support actually works', linked.links.resumeVersionId)
  assert(linked.links.atsReportId === rescore.id, 'item 3: the application stores the re-scored (job-specific) ATS report id, not the original master-resume analysis', linked.links.atsReportId)

  // ---- Score before/after snapshot comes from the REAL re-score, never a guess ----
  assert(linked.resume_score_after === rescore.overall_ats_score, 'item 4: resume_score_after reflects the real job-specific re-score', `${linked.resume_score_after} vs ${rescore.overall_ats_score}`)
  assert(linked.resume_score_before === rescore.overall_ats_score, 'item 5: resume_score_before is set from that same score (first link on this application)', String(linked.resume_score_before))

  // ---- A timeline event was actually recorded for the version linkage, not only the resumeId one ----
  const events = await timelineService.list({ applicationId: app.id, userId })
  const versionEvent = events.find(e => e.type === 'resume_linked' && e.detail === `resumeVersionId=${version.id}`)
  assert(!!versionEvent, "item 6: a 'resume_linked' timeline event is recorded specifically for the resumeVersionId key, not only for resumeId", JSON.stringify(events.map(e => e.detail)))
  const resumeIdEvent = events.find(e => e.type === 'resume_linked' && e.detail === `resumeId=${variant.id}`)
  assert(!!resumeIdEvent, 'item 7: a separate resume_linked event is also recorded for the resumeId key itself', JSON.stringify(events.map(e => e.detail)))
  const atsEvent = events.find(e => e.type === 'ats_linked' && e.detail === `atsReportId=${rescore.id}`)
  assert(!!atsEvent, 'item 7b: an ats_linked event is recorded for the job-specific re-score itself', JSON.stringify(events.map(e => e.detail)))

  // ---- The pre-existing cross-check guardrail still protects this new variant-based shape ----
  const otherApp = await applicationsService.create(userId, { company: 'Other Co', role: 'Other Role' })
  const unrelatedReport = await repos.ats.create({ userId, resumeId: master.id, overall_ats_score: 50 }) // scored for the MASTER, not the variant
  try {
    await applicationsService.link({ id: otherApp.id, userId, links: { resumeId: variant.id, atsReportId: unrelatedReport.id } })
    assert(false, 'item 8: linking a job-specific variant together with an ATS report scored for a DIFFERENT resume is refused')
  } catch (e) { assert(e.code === 'RESUME_ATS_MISMATCH', 'item 8: linking a job-specific variant together with an ATS report scored for a DIFFERENT resume is refused', e.code) }

  // ---- Cross-user isolation: a different user cannot link using another user's application/variant ----
  const otherUserId = 'user_stepg_other_' + Date.now()
  try {
    await applicationsService.link({ id: app.id, userId: otherUserId, links: { resumeId: variant.id, resumeVersionId: version.id } })
    assert(false, 'item 9: a different user cannot link onto an application they do not own')
  } catch (e) { assert(e.code === 'APP_NOT_FOUND', 'item 9: a different user cannot link onto an application they do not own', e.code) }

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll resume-version-linkage (STEP G) assertions passed.')
}

run().catch(e => { console.error('Test run crashed:', e); process.exit(1) })
