// Oct 2026 -- change detection for the hourly company-source ingestion.
//
// WHY THIS EXISTS: Render's own bandwidth meter for notcookedjobs-production
// (and for the notcookedjobs-prod-validation copy) shows a flat ~2.05GB/day --
// ~85MB in EVERY hour -- from the day the registry grew to 66 companies, no
// matter how much real traffic the site had. That is the hourly ingestion
// run re-uploading every job (full description included, ~8KB each, ~10.6k
// jobs) to Atlas with a `$set` of the whole document, even though a job board
// changes by a few percent per hour. Render bills outbound traffic to the
// public internet (service-initiated traffic such as this included) at
// $0.15/GB beyond the workspace allowance (5GB Hobby / 25GB Pro), so two
// services x ~60GB a month is a real line item -- and every one of those
// bytes was also serialized to BSON in memory first.
//
// The fix is to fingerprint each job's CONTENT, compare it with the
// fingerprint stored on the existing document, and send the full document
// only when it is new or actually changed; an unchanged job just gets its
// last_seen_at / last_verified_at / status refreshed (a ~150-byte update).
// Nothing about what is stored for a job changes -- only how often the
// unchanged part is re-sent.
//
// To force every job to be re-sent once (e.g. after hand-editing documents in
// Atlas): db.ingested_company_jobs.updateMany({}, { $unset: { content_hash: 1 } })
//
// Kill switch: COMPANY_SOURCE_CHANGE_ONLY_WRITES=0 on the web service makes
// every run upsert every job in full again (the pre-fix behaviour) -- see
// createCompanySourceService() in company-source.service.js. No migration is
// needed in either direction: documents keep their content_hash while it is off.

import { createHash } from 'crypto'

// Fields that legitimately differ on every run WITHOUT the job having changed
// (they are refreshed by the cheap "touch" update instead), or that the
// pipeline owns rather than the adapter. Everything else on the canonical job
// is content and is part of the fingerprint -- including any field a future
// adapter adds, so a change to it can never be silently skipped.
const NON_CONTENT_FIELDS = new Set(['first_seen_at', 'last_seen_at', 'last_verified_at', 'status'])

/** toCanonicalJob() (canonical-job.js) falls back to `posted_at = now` when the
 * ATS gave no posting date, and stamps `last_verified_at = now` from the very
 * same instant -- so for an undated job the two are identical, and the value
 * moves forward on every run without the job changing. That is not content:
 * it is excluded from the fingerprint, and the touch update re-stamps it, so
 * the stored value is exactly what a full upsert stored before this change.
 * (A real ATS date can never equal the ingestion instant to the millisecond.) */
export function hasFallbackPostedAt(job) {
  return job.posted_at != null && job.posted_at === job.last_verified_at
}

/** Stable SHA-1 of a canonical job's content (see NON_CONTENT_FIELDS and
 * hasFallbackPostedAt). Field order follows the adapter's own object
 * construction, which is fixed in code, so the same job always hashes the
 * same; if an adapter ever reorders fields the only effect is one extra full
 * re-upload of that source. */
export function jobContentHash(job) {
  const h = createHash('sha1')
  const fallbackPostedAt = hasFallbackPostedAt(job)
  for (const key of Object.keys(job)) {
    if (NON_CONTENT_FIELDS.has(key)) continue
    h.update(key)
    h.update('\u0000')
    if (key === 'posted_at' && fallbackPostedAt) {
      h.update('f:undated') // its own tag: can never collide with a real string/JSON value
    } else {
      const v = job[key]
      // Type-tag so the string "null" and the value null can never collide.
      // (Two update() calls rather than one template string: a description is
      // ~8KB and there are ~10k jobs per run, so don't copy each one.)
      if (typeof v === 'string') { h.update('s:'); h.update(v) } else h.update(`j:${JSON.stringify(v ?? null)}`)
    }
    h.update('\u0001')
  }
  return h.digest('hex')
}

/** Cheap estimate (bytes) of what a full upsert of this job puts on the wire --
 * descriptions dominate, so this is the description plus the other string
 * fields plus a fixed allowance for keys/ids/metadata. Used only for the
 * `writes.approx_upload_mb` figure in the ingestion response, so the effect of
 * change-only writes is visible in the cron log; never for any decision. */
export function approxJobBytes(job) {
  return (job.description ? job.description.length : 0)
    + (job.title ? job.title.length : 0)
    + (job.location ? job.location.length : 0)
    + (job.application_url ? job.application_url.length : 0)
    + 700
}
