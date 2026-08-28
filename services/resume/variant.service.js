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
}
