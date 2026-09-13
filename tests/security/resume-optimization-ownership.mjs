#!/usr/bin/env node
// Resume Intelligence / Job-Specific Optimization phase — STEP J canonical
// security/ownership acceptance test for the whole B-G surface (JD/resume
// analysis, gap recommendations, before/after editing, projected-score
// recalculation, job-specific versioning, Application Workspace linkage).
//
// This file focuses specifically on ownership/cross-user attack scenarios
// that are NOT already covered elsewhere, rather than re-deriving the full
// functional test suites (see tests/resume/job-specific-optimization.mjs,
// tests/resume/projected-score.mjs, tests/resume/resume-versioning.mjs, and
// tests/applications/resume-version-linkage.mjs for the exhaustive
// correctness coverage of each step) — this file's job is proving an
// ATTACKER with a real account of their own cannot use any new route in
// this phase to read, graft, or mutate another user's resume, version, or
// re-score, and that a denied attempt leaves zero trace.
//
// Genuinely new coverage here (not exercised by any other file):
//   - versionsService.get() cross-user denial in isolation (every other
//     file only exercises it indirectly through finalizeVersionAsResume)
//   - an attacker who owns a REAL resume trying to graft a stolen victim
//     version onto THEIR OWN resume (distinct from "forged ids entirely"),
//     and the reverse: attaching their OWN version under the VICTIM's
//     resumeId (denied by a different check — a resumeId/version mismatch
//     rather than an ownership lookup miss — but still a full denial)
//   - atsService.analyze() refusing to re-score a resumeId the caller does
//     not own — the exact primitive /resume/project-score and
//     finalizeVersionAsResume's re-score step both rely on
//   - proving a denied attack leaves the victim's master resume AND the
//     total resume count completely unchanged (no silent partial effect)
//
// Runs against a fake in-Mongo-shape harness (same pattern as
// tests/applications/application-tracking.mjs) — no network access to a
// real MongoDB Atlas cluster required.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/security/resume-optimization-ownership.mjs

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

process.env.MONGO_URL = 'mongodb://fake-for-resume-optimization-ownership-test/'
global.__jobhunter_mongo__ = { client: null, db: new FakeDb(), indexed: true }

const { repos } = await import('../../repositories/index.js')
const { versionsService } = await import('../../services/resume/versions.service.js')
const { variantService } = await import('../../services/resume/variant.service.js')
const { atsService } = await import('../../services/ats/ats.service.js')

async function run() {
  const userA = 'user_ownA_' + Date.now()
  const userB = 'user_ownB_' + Date.now() // a real attacker with their OWN real account/resume

  const masterA = await repos.resume.create({ userId: userA, file_name: 'a.pdf', job_title: 'Backend Engineer', resume_text: 'VICTIM MASTER TEXT — must never change.' })
  const masterB = await repos.resume.create({ userId: userB, file_name: 'b.pdf', job_title: 'Backend Engineer', resume_text: 'ATTACKER OWN MASTER TEXT.' })

  const versionA = await versionsService.record({ userId: userA, resumeId: masterA.id, kind: 'rewrite', source: 'ai', resume_text: 'Victim accepted, improved text.', status: 'accepted' })
  const versionB = await versionsService.record({ userId: userB, resumeId: masterB.id, kind: 'rewrite', source: 'ai', resume_text: 'Attacker accepted, improved text.', status: 'accepted' })

  // ============== 1/2: versionsService.get() ownership scoping in isolation ==============
  assert((await versionsService.get(versionA.id, userB)) == null, 'item 1: a different user reading VICTIM\'s version id gets nothing — versionsService.get() is ownership-scoped, not just an id lookup')
  assert((await versionsService.get(versionA.id, userA))?.id === versionA.id, 'item 2: the real owner CAN read their own version — proves item 1 is real ownership scoping, not a blanket bug')

  // ============== 3: attacker cannot graft a STOLEN victim version onto THEIR OWN resume ==============
  let graftErr = null
  try { await variantService.finalizeVersionAsResume({ userId: userB, resumeId: masterB.id, versionId: versionA.id }) }
  catch (e) { graftErr = e }
  assert(graftErr?.code === 'VERSION_NOT_FOUND', "item 3: an attacker with a REAL account and a REAL resume cannot finalize the VICTIM's versionId onto their own resumeId — denied at the ownership-scoped version lookup, before any variant is ever created", graftErr?.code)

  // ============== 4: attacker cannot attach their OWN version under the VICTIM's resumeId ==============
  // versionsService.get(versionB.id, userB) legitimately succeeds here — the
  // attacker really does own versionB. The denial instead comes from
  // versionBelongsToResume() rejecting the mismatch between versionB's real
  // resumeId (masterB.id) and the requested masterA.id, one line later in
  // finalizeVersionAsResume. Still a full, unconditional denial — and one
  // that discloses nothing about whether masterA.id exists or who owns it,
  // since the only version ever inspected is one the attacker already owns.
  let hijackErr = null
  try { await variantService.finalizeVersionAsResume({ userId: userB, resumeId: masterA.id, versionId: versionB.id }) }
  catch (e) { hijackErr = e }
  assert(hijackErr?.code === 'VERSION_MISMATCH', "item 4: an attacker also cannot finalize their OWN version under the VICTIM's resumeId — denied by the version-belongs-to-resume check, with zero disclosure about masterA.id's existence or ownership", hijackErr?.code)

  // ============== 5/6: both denied attacks left ZERO trace ==============
  const masterAAfter = await repos.resume.findById(masterA.id, userA)
  assert(masterAAfter.resume_text === 'VICTIM MASTER TEXT — must never change.', "item 5: the victim's master resume text is byte-for-byte unchanged after two denied attack attempts", masterAAfter.resume_text)
  const [resumesA, resumesB] = await Promise.all([repos.resume.findByUser(userA, { limit: 100 }), repos.resume.findByUser(userB, { limit: 100 })])
  assert(resumesA.length === 1 && resumesB.length === 1, 'item 6: neither denied attack created any new resume row for either user — a failed finalize has no partial/silent side effect', `A=${resumesA.length} B=${resumesB.length}`)

  // ============== 7: a forged/nonexistent versionId is refused the same way ==============
  let forgedErr = null
  try { await variantService.finalizeVersionAsResume({ userId: userA, resumeId: masterA.id, versionId: 'not-a-real-version-id' }) }
  catch (e) { forgedErr = e }
  assert(forgedErr?.code === 'VERSION_NOT_FOUND', 'item 7: a completely fabricated versionId is refused identically, never silently ignored')

  // ============== 8: atsService.analyze() refuses to re-score a resumeId the caller does not own ==============
  // This is the exact ownership primitive /resume/project-score and
  // finalizeVersionAsResume's own re-score step both rely on.
  let rescoreErr = null
  try { await atsService.analyze({ userId: userB, resumeId: masterA.id, jobDescription: 'Senior Backend Engineer' }) }
  catch (e) { rescoreErr = e }
  assert(rescoreErr?.code === 'RESUME_NOT_FOUND', "item 8: an attacker cannot re-score the VICTIM's resumeId under their own userId — atsService.analyze() is ownership-scoped", rescoreErr?.code)

  // ============== 9/10: the legitimate happy path still works (paranoia hasn't broken it) ==============
  const legit = await variantService.finalizeVersionAsResume({ userId: userA, resumeId: masterA.id, versionId: versionA.id, jobTitle: 'Senior Backend Engineer' })
  assert(!!legit.variant?.id, 'item 9: the REAL owner finalizing their OWN accepted version still succeeds normally')
  assert(legit.variant.userId === userA, "item 10: the resulting variant's userId is always the real, server-derived owner — never forgeable via any parameter this function accepts", legit.variant.userId)

  // ============== 11/12/13: application-linkage ownership — light restatement ==============
  // Exhaustive coverage (cross-user link denial, RESUME_ATS_MISMATCH,
  // resume_score_before/after persistence) lives in
  // tests/applications/resume-version-linkage.mjs and
  // tests/security/application-ownership.mjs — restated here briefly so
  // this one file stands as the canonical STEP J security acceptance
  // record for the whole phase, per directive §30.
  const { applicationsService } = await import('../../services/applications/applications.service.js')
  const app = await applicationsService.create(userA, { company: 'Acme', role: 'Senior Backend Engineer' })
  let linkAttackErr = null
  try { await applicationsService.link({ id: app.id, userId: userB, links: { resumeId: legit.variant.id } }) }
  catch (e) { linkAttackErr = e }
  assert(linkAttackErr?.code === 'APP_NOT_FOUND', "item 11: an attacker cannot link ANYTHING onto the victim's application — denied before the links bag is even inspected", linkAttackErr?.code)
  const rescore = await atsService.analyze({ userId: userA, resumeId: legit.variant.id, jobDescription: 'Senior Backend Engineer' })
  const linked = await applicationsService.link({ id: app.id, userId: userA, links: { resumeId: legit.variant.id, resumeVersionId: versionA.id, atsReportId: rescore.id } })
  assert(linked.resume_score_before === rescore.overall_ats_score && linked.resume_score_after === rescore.overall_ats_score, 'item 12: score before/after persistence still works correctly through this ownership-hardened path', `${linked.resume_score_before}/${linked.resume_score_after} vs ${rescore.overall_ats_score}`)
  const unrelatedReport = await repos.ats.create({ userId: userA, resumeId: masterA.id, overall_ats_score: 40 })
  let mismatchErr = null
  try { await applicationsService.link({ id: app.id, userId: userA, links: { resumeId: legit.variant.id, atsReportId: unrelatedReport.id } }) }
  catch (e) { mismatchErr = e }
  assert(mismatchErr?.code === 'RESUME_ATS_MISMATCH', 'item 13: the RESUME_ATS_MISMATCH guardrail still holds for job-specific variants, not just master resumes', mismatchErr?.code)

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll resume-optimization-ownership (STEP J) assertions passed.')
}

run().catch(e => { console.error('Test run crashed:', e); process.exit(1) })
