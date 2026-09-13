#!/usr/bin/env node
// Resume Intelligence / Job-Specific Optimization phase — STEP F regression
// suite for variantService.finalizeVersionAsResume() (services/resume/variant.service.js)
// and its Studio delegation (studioService.finalizeJobSpecificVariant).
//
// This is the shared "make an already-approved version a real, independent
// resume" operation the directive requires (§12 master resume must never be
// silently overwritten; §35-F job-specific versioning). It was extracted
// from StudioService.finalizeJobSpecificVariant (Phase 11) so the plain
// /ats Job-Specific Optimization workspace can reach identical behavior
// without a Studio session — this suite proves BOTH callers behave
// identically against the REAL repository/service code, not a
// reimplementation of it.
//
// Runs against a fake in-Mongo-shape harness (same pattern as
// tests/applications/application-tracking.mjs) so no network access to a
// real MongoDB Atlas cluster is required. Deliberately does NOT touch
// services/applications/applications.service.js's link() — that wiring
// (STEP G: Application Workspace connection) has its own dedicated
// coverage.
//
// Run with: node --import ./scripts/lib/register-at-alias.mjs tests/resume/resume-versioning.mjs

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

process.env.MONGO_URL = 'mongodb://fake-for-resume-versioning-test/'
global.__jobhunter_mongo__ = { client: null, db: new FakeDb(), indexed: true }

const { repos } = await import('../../repositories/index.js')
const { versionsService } = await import('../../services/resume/versions.service.js')
const { variantService } = await import('../../services/resume/variant.service.js')
const { studioService } = await import('../../services/studio/studio.service.js')
const { StudioSessionMongoRepository } = await import('../../repositories/mongo/studio.mongo.repo.js')
const studioSessionRepo = new StudioSessionMongoRepository()

const JD_TEXT = `Senior Backend Engineer\nRequired: 5+ years backend, Python, AWS, Kafka.`

async function run() {
  const userId = 'user_stepf_' + Date.now()
  const otherUserId = 'user_stepf_other_' + Date.now()

  const master = await repos.resume.create({ userId, file_name: 'master.pdf', job_title: 'Backend Engineer', resume_text: 'ORIGINAL MASTER TEXT — unchanged.' })

  // ============== item 1: an unknown versionId is refused, never silently ignored ==============
  try {
    await variantService.finalizeVersionAsResume({ userId, resumeId: master.id, versionId: 'does-not-exist' })
    assert(false, 'item 1: an unknown versionId throws VERSION_NOT_FOUND')
  } catch (e) { assert(e.code === 'VERSION_NOT_FOUND', 'item 1: an unknown versionId throws VERSION_NOT_FOUND', e.code) }

  // ============== item 2: a version belonging to a DIFFERENT resume is refused ==============
  const otherResume = await repos.resume.create({ userId, file_name: 'other.pdf' })
  const foreignVersion = await versionsService.record({ userId, resumeId: otherResume.id, kind: 'rewrite', source: 'ai', resume_text: 'irrelevant', status: 'accepted' })
  try {
    await variantService.finalizeVersionAsResume({ userId, resumeId: master.id, versionId: foreignVersion.id })
    assert(false, 'item 2: a version created for a different resume throws VERSION_MISMATCH')
  } catch (e) { assert(e.code === 'VERSION_MISMATCH', 'item 2: a version created for a different resume throws VERSION_MISMATCH', e.code) }

  // ============== item 3: a still-'proposed' version is refused — directive §6: only user-approved text may become a resume ==============
  const proposedVersion = await versionsService.record({ userId, resumeId: master.id, kind: 'rewrite', source: 'ai', resume_text: 'AI proposed, not yet reviewed', status: 'proposed' })
  try {
    await variantService.finalizeVersionAsResume({ userId, resumeId: master.id, versionId: proposedVersion.id })
    assert(false, "item 3: a 'proposed' (not yet accepted/edited) version throws VERSION_NOT_APPROVED")
  } catch (e) { assert(e.code === 'VERSION_NOT_APPROVED', "item 3: a 'proposed' (not yet accepted/edited) version throws VERSION_NOT_APPROVED", e.code) }

  // ============== item 4: cross-user access resolves as not-found, never leaking another user's version ==============
  try {
    await variantService.finalizeVersionAsResume({ userId: otherUserId, resumeId: master.id, versionId: proposedVersion.id })
    assert(false, 'item 4: a different user cannot finalize a version they do not own')
  } catch (e) { assert(e.code === 'VERSION_NOT_FOUND', 'item 4: a different user cannot finalize a version they do not own (ownership is enforced at the versionsService.get() lookup itself)', e.code) }

  // ============== item 5: an ACCEPTED version successfully becomes a real, independent resume ==============
  const acceptedText = 'Backend Engineer with 6 years building high-throughput payment systems.\n- Led the Kafka-based fraud pipeline using Python and AWS.'
  const acceptedVersion = await versionsService.record({ userId, resumeId: master.id, kind: 'rewrite', source: 'ai', resume_text: acceptedText, status: 'accepted' })
  const out1 = await variantService.finalizeVersionAsResume({ userId, resumeId: master.id, versionId: acceptedVersion.id, jobTitle: 'Senior Backend Engineer' })
  assert(!!out1.variant?.id && out1.variant.id !== master.id, 'item 5a: creates a REAL resume row with its own id, distinct from the master', out1.variant?.id)
  assert(out1.variant.resume_text === acceptedText, "item 5b: the variant's resume_text is exactly the accepted version's text — never re-generated, never truncated")
  assert(out1.variant.is_master === false, 'item 5c: a job-specific variant is never itself marked as the master')
  assert(out1.variant.variant_of === master.id, 'item 5d: variant_of correctly traces back to the master resume')
  assert(out1.variant.job_title === 'Senior Backend Engineer', 'item 5e: an explicit jobTitle argument is honored on the variant')
  assert(Array.isArray(out1.variant.provenance) && out1.variant.provenance.length === 1, 'item 5f: exactly one provenance entry is recorded')
  assert(out1.variant.provenance[0].version_id === acceptedVersion.id && out1.variant.provenance[0].action === 'accepted', 'item 5g: provenance records the exact source version id and its accepted/edited action, never fabricated', JSON.stringify(out1.variant.provenance[0]))
  assert(out1.rescore === null, 'item 5h: with no jobDescription supplied, no re-score is attempted — rescore is explicitly null, never a guessed number')

  // ============== item 6: an EDITED version is equally eligible (both accepted and edited are user-approved terminal states) ==============
  const editedVersion = await versionsService.record({ userId, resumeId: master.id, kind: 'rewrite', source: 'ai', resume_text: 'user-edited text', status: 'edited' })
  const out2 = await variantService.finalizeVersionAsResume({ userId, resumeId: master.id, versionId: editedVersion.id })
  assert(out2.variant.resume_text === 'user-edited text', "item 6: an 'edited' version (not just 'accepted') can also become a job-specific resume")

  // ============== item 7: the MASTER resume is never mutated by any of the above ==============
  const masterAfter = await repos.resume.findById(master.id, userId)
  assert(masterAfter.resume_text === 'ORIGINAL MASTER TEXT — unchanged.', "item 7a: the master resume's text is byte-for-byte unchanged after multiple variants were created from it", masterAfter.resume_text)
  assert(!masterAfter.variant_of, 'item 7b: the master resume never itself becomes a variant of anything')

  // ============== item 8: variant-of-a-variant is impossible — always traces to the TRUE master ==============
  const intermediateVariant = await repos.resume.create({ userId, file_name: 'intermediate.pdf', is_master: false, variant_of: master.id, resume_text: 'intermediate variant text' })
  const versionOnIntermediate = await versionsService.record({ userId, resumeId: intermediateVariant.id, kind: 'rewrite', source: 'ai', resume_text: 'further optimized text', status: 'accepted' })
  const out3 = await variantService.finalizeVersionAsResume({ userId, resumeId: intermediateVariant.id, versionId: versionOnIntermediate.id })
  assert(out3.variant.variant_of === master.id, 'item 8: finalizing a version on an already-a-variant resume still traces variant_of back to the TRUE master, never variant-of-a-variant', out3.variant.variant_of)

  // ============== item 9: with a jobDescription, a REAL re-score is attempted against the NEW variant (never the old resume) ==============
  const jdVersion = await versionsService.record({ userId, resumeId: master.id, kind: 'rewrite', source: 'ai', resume_text: acceptedText, status: 'accepted' })
  const out4 = await variantService.finalizeVersionAsResume({ userId, resumeId: master.id, versionId: jdVersion.id, jobDescription: JD_TEXT })
  if (out4.rescore && !out4.rescore.error) {
    assert(typeof out4.rescore.overall_ats_score === 'number', 'item 9a: a real ATS re-score is attached when a jobDescription is supplied', JSON.stringify(out4.rescore.overall_ats_score))
    assert(out4.rescore.resumeId === out4.variant.id, 'item 9b: the re-score is scored against the NEW variant, never the original master or an earlier version', `${out4.rescore.resumeId} vs ${out4.variant.id}`)
  } else {
    // Matches the established house convention (tests/resume/projected-score.mjs item
    // 5): this sandbox has no live AI credentials for the engine's optional semantic
    // layer. Degrading to a visible {error} shape here is acceptable; a silent crash or
    // a fabricated score is not — exactly what finalizeVersionAsResume's try/catch exists
    // to prevent.
    assert(!!out4.rescore?.error, 'item 9c: when re-scoring cannot complete in this sandbox, it degrades to a visible {error} shape rather than crashing the whole finalize call', JSON.stringify(out4.rescore))
  }

  // ============== item 10: Studio callers get IDENTICAL behavior via delegation (studioService.finalizeJobSpecificVariant) ==============
  const session = await studioSessionRepo.create({ userId, resumeId: master.id, jobDescription: null, targetRole: 'Staff Backend Engineer' })
  const studioVersion = await versionsService.record({ userId, resumeId: master.id, kind: 'rewrite', source: 'ai', resume_text: 'studio-sourced accepted text', status: 'accepted' })
  const studioOut = await studioService.finalizeJobSpecificVariant(userId, session.id, studioVersion.id)
  assert(Object.keys(studioOut).sort().join(',') === 'rescore,variant', "item 10a: the Studio-facing method's return shape is unchanged by the refactor — exactly {variant, rescore}, nothing more, nothing less", Object.keys(studioOut).sort().join(','))
  assert(studioOut.variant.resume_text === 'studio-sourced accepted text' && studioOut.variant.job_title === 'Staff Backend Engineer', "item 10b: the Studio session's own targetRole is still honored as the variant's job_title exactly as before the refactor")
  const sessionAfter = await studioSessionRepo.findById(session.id, userId)
  assert(sessionAfter.jobSpecificVariant?.resumeId === studioOut.variant.id && sessionAfter.jobSpecificVariant?.versionId === studioVersion.id, 'item 10c: the Studio session document still records jobSpecificVariant exactly as the pre-refactor method did', JSON.stringify(sessionAfter.jobSpecificVariant))
  try {
    await studioService.finalizeJobSpecificVariant(userId, 'no-such-session', studioVersion.id)
    assert(false, 'item 10d: an unknown Studio sessionId still throws NOT_FOUND before ever reaching the shared function')
  } catch (e) { assert(e.code === 'NOT_FOUND', 'item 10d: an unknown Studio sessionId still throws NOT_FOUND before ever reaching the shared function', e.code) }

  if (failures > 0) {
    console.error(`\n${failures} assertion(s) failed.`)
    process.exit(1)
  }
  console.log('\nAll resume-versioning (STEP F) assertions passed.')
}

run().catch(e => { console.error('Test run crashed:', e); process.exit(1) })
