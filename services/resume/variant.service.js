// Master Resume + job-specific variants (Phase 6).
//
// Prior to this file, every resume upload was an independent document with
// no relationship to any other -- no "this is my canonical resume" concept,
// and no way to generate a job-tailored copy without it being just another
// unrelated upload (confirmed by the Phase 6 audit: no `is_master`,
// `variant_of`, or `provenance` field existed anywhere in the schema).
//
// Design: additive fields only on the existing `resumes` collection --
// `is_master` (bool), `variant_of` (id of the master resume, null for a
// master/independent upload), `provenance` (array describing how a variant's
// content was produced). No migration is required: a user with resumes from
// before this feature existed simply has no resume with `is_master: true`
// yet, and getMaster() below lazily elects one (most recently created) the
// first time it's asked, rather than requiring a backfill job.
//
// A variant is a REAL, independent resume document (own id, own encrypted
// resume_text) -- never a diff or a pointer into the master's text -- so it
// can be scored by the ATS engine, rewritten, exported, etc. exactly like
// any other resume, while `variant_of` traces it back to its origin and
// `provenance` records why each piece of its content differs from the
// master. The master resume itself is never mutated by variant creation.
import { repos } from '@/repositories'
import { encryptText } from '@/services/security/encryption'
import { versionsService } from '@/services/resume/versions.service'
import { atsService } from '@/services/ats/ats.service'
import { isVersionApprovedForVariant, versionBelongsToResume, resolveMasterResumeId } from '@/services/studio/variant-eligibility.js'

export const variantService = {
  /** Get the user's master resume, lazily electing one if none is marked yet. */
  async getMaster(userId) {
    const col = await repos.resume.col()
    const existing = await col.findOne({ userId, is_master: true }, { projection: { _id: 0 } })
    if (existing) return repos.resume.findById(existing.id, userId) // re-fetch via repo for decryption
    // Lazy election: no resume has ever been marked master. Pick the oldest
    // non-variant upload (the user's first/primary resume) so long-time
    // users get a sensible default without any explicit action.
    const candidates = await col.find({ userId, variant_of: { $exists: false } }).sort({ createdAt: 1 }).limit(1).project({ _id: 0 }).toArray()
    const pick = candidates[0]
    if (!pick) return null
    await col.updateOne({ id: pick.id, userId }, { $set: { is_master: true, updatedAt: new Date().toISOString() } })
    return repos.resume.findById(pick.id, userId)
  },

  /** Explicitly promote a resume to master. Un-marks any previous master (a user has exactly one at a time). */
  async promoteToMaster(resumeId, userId) {
    const target = await repos.resume.findById(resumeId, userId)
    if (!target) { const e = new Error('Resume not found'); e.code = 'RESUME_NOT_FOUND'; throw e }
    const col = await repos.resume.col()
    const now = new Date().toISOString()
    await col.updateMany({ userId, is_master: true }, { $set: { is_master: false, updatedAt: now } })
    await col.updateOne({ id: resumeId, userId }, { $set: { is_master: true, updatedAt: now } })
    return repos.resume.findById(resumeId, userId)
  },

  /**
   * Create a job-specific variant of a master resume. `resumeText` is the
   * final text for the variant (e.g. after the caller has run it through
   * rewriteService with gap-intelligence context) -- this method's job is
   * purely to persist it as a properly-linked, provenance-tracked variant,
   * never to generate content itself. The master resume is never touched.
   */
  async createVariant({ userId, masterResumeId, jobDescription = null, jobTitle = null, resumeText, provenance = [] }) {
    const master = await repos.resume.findById(masterResumeId, userId)
    if (!master) { const e = new Error('Master resume not found'); e.code = 'MASTER_NOT_FOUND'; throw e }
    if (!resumeText?.trim()) { const e = new Error('resumeText required'); e.code = 'RESUME_TEXT_REQUIRED'; throw e }
    return repos.resume.create({
      userId,
      file_name: `${master.file_name || 'resume'} (variant)`,
      file_size: Buffer.byteLength(resumeText, 'utf8'),
      file_format: master.file_format || 'text',
      pages: master.pages || null,
      job_title: jobTitle || master.job_title || null,
      job_description: jobDescription || null,
      resume_text: encryptText(resumeText),
      analysis: null, // variants are scored on demand via /ats/analyze, not re-run automatically here
      provider: master.provider || null,
      is_master: false,
      variant_of: masterResumeId,
      provenance, // [{ skill, tier, action: 'accepted'|'edited'|'rejected', version_id, note }]
    })
  },

  async listVariants(masterResumeId, userId) {
    return repos.resume.findByUser(userId, { limit: 50, filter: { variant_of: masterResumeId } })
  },

  /**
   * Resume Intelligence / Job-Specific Optimization phase — STEP F.
   *
   * This is the shared "make an approved version a real, independent
   * resume" operation. It was originally written inline inside
   * StudioService.finalizeJobSpecificVariant (Phase 11), reachable only from
   * a 16-scene Studio session. That logic is extracted here unchanged so the
   * plain /ats Job-Specific Optimization workspace — which has no Studio
   * session at all — can call it directly; StudioService now delegates to
   * this method instead of duplicating it (see studio.service.js).
   *
   * Creates NO new AI content: `versionId` must already be a resume_versions
   * row the user has reviewed and explicitly accepted or edited via the
   * existing Preview/Accept/Edit/Reject flow (services/resume/versions.service.js).
   * The master resume (resolved from `resumeId`, tracing through variant_of
   * if `resumeId` itself is already a variant) is never mutated — this only
   * ever creates a brand-new variant row via createVariant() above.
   *
   * Re-scoring only happens when a jobDescription is supplied, exactly like
   * the original Studio-only behavior (a Studio session always has one on
   * its `session.jobDescription`; a direct /ats caller passes its own).
   */
  async finalizeVersionAsResume({ userId, resumeId, versionId, jobDescription = null, jobTitle = null, note = null }) {
    const version = await versionsService.get(versionId, userId)
    if (!version) { const e = new Error('Version not found'); e.code = 'VERSION_NOT_FOUND'; throw e }
    if (!versionBelongsToResume(version, resumeId)) { const e = new Error('Version does not belong to this resume'); e.code = 'VERSION_MISMATCH'; throw e }
    if (!isVersionApprovedForVariant(version)) {
      const e = new Error(`Version is '${version.status}' — only an accepted or edited version can become a job-specific resume`)
      e.code = 'VERSION_NOT_APPROVED'
      throw e
    }

    const baseResume = await repos.resume.findById(resumeId, userId)
    if (!baseResume) { const e = new Error('Resume not found'); e.code = 'RESUME_NOT_FOUND'; throw e }
    const masterResumeId = resolveMasterResumeId(baseResume)

    const variant = await this.createVariant({
      userId,
      masterResumeId,
      jobDescription: jobDescription || null,
      jobTitle: jobTitle || baseResume.job_title || null,
      resumeText: version.resume_text,
      provenance: [{
        version_id: version.id,
        action: version.status, // 'accepted' | 'edited'
        ats_report_id: version.ats_report_id || null,
        note: note || 'Created from Resume Intelligence — Job-Specific Optimization',
      }],
    })

    // ATS Re-score, against the same JD, per the desired flow's final step.
    let rescore = null
    if (jobDescription) {
      try { rescore = await atsService.analyze({ userId, resumeId: variant.id, jobDescription }) }
      catch (e) { rescore = { error: e.message } }
    }

    return { variant, rescore, version }
  },
}
