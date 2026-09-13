// Round 23 — canonical job schema (Part 7 of the comprehensive audit).
//
// Every direct-source adapter (services/jobs/sources/adapters/*) maps its
// platform's raw response through `toCanonicalJob()` so every ingested job,
// regardless of source, carries the exact same shape. This is stricter than
// the pre-existing aggregator-provider shape (services/jobs/providers/*),
// which is missing several of these fields (see NOTCOOKEDJOBS_PROGRESS.md's
// Part 7 audit findings) — new direct-source jobs get the full shape from
// day one; aggregator jobs keep their existing shape unchanged so as not to
// risk regressing the live search path this round.
//
// Fields marked "set by the ingestion pipeline" are NOT set by the adapter
// itself — an adapter has no way to honestly know whether a job is new or
// has been seen before. Only services/jobs/sources/company-source.service.js
// (which persists jobs across ingestion runs) can set those.

export const REQUIRED_CANONICAL_FIELDS = [
  'title', 'company', 'description', 'location', 'workplace_type', 'employment_type',
  'source', 'source_job_id', 'application_url', 'company_careers_url',
  'posted_at', 'first_seen_at', 'last_seen_at', 'last_verified_at', 'status', 'source_metadata',
]

/**
 * Builds one canonical job record from adapter-normalized fields. The
 * ingestion pipeline fills in first_seen_at/last_seen_at/status afterward
 * (see company-source.service.js) — an adapter always sets last_verified_at
 * itself, since "verified" here just means "this HTTP response, right now,
 * really contained this job," which the adapter genuinely knows.
 */
export function toCanonicalJob({
  title, company, description, location, workplaceType, employmentType,
  source, sourceJobId, applicationUrl, companyCareersUrl, postedAt, sourceMetadata,
}) {
  const now = new Date().toISOString()
  return {
    title: title || 'Untitled role',
    company: company || 'Unknown',
    description: description || '',
    location: location || 'Not specified',
    // 'remote' | 'hybrid' | 'onsite' | 'unspecified' — an honest enum, never
    // guessed beyond what the source itself states (Part 7 flagged the
    // existing aggregator pipeline's `remote` field as a regex GUESS off the
    // title/description; direct-source jobs instead trust the ATS's own
    // structured field when it provides one, and fall back to
    // 'unspecified' — never to a guess — when it doesn't).
    workplace_type: ['remote', 'hybrid', 'onsite'].includes(workplaceType) ? workplaceType : 'unspecified',
    employment_type: employmentType || 'unspecified',
    source,
    source_job_id: String(sourceJobId),
    application_url: applicationUrl || null,
    company_careers_url: companyCareersUrl || null,
    posted_at: postedAt || now,
    // ---- set by the ingestion pipeline on persist (see company-source.service.js) ----
    first_seen_at: null,
    last_seen_at: null,
    status: 'active',
    // ---- an adapter CAN honestly set this: this fetch really did just verify it ----
    last_verified_at: now,
    source_metadata: sourceMetadata || {},
  }
}

/** Dedup/identity key — mirrors services/jobs/providers/registry.js's own
 * `source:external_id` primary key, so a direct-source job and an
 * aggregator-sourced copy of a job with a genuinely different ID still get
 * a second-tier merge opportunity via the shared title+company+city key used
 * throughout this codebase (jobs.service.js normalizeTitleForDedup,
 * registry.js's globalSeen key) — never via title alone.
 */
export function canonicalDedupKey(job) {
  return `${job.source}:${job.source_job_id}`.toLowerCase()
}

/**
 * Bridges a canonical direct-source job into the legacy provider-job shape
 * services/jobs/jobs.service.js already knows how to score/sort/filter
 * (services/jobs/providers/*.provider.js's shape) — additively: every
 * legacy field the existing pipeline reads is added on TOP of the full
 * canonical object, so nothing already-shipped in jobs.service.js needed to
 * change to accept these jobs, while the frontend/UI can still read the
 * full Part 7 canonical fields (source_job_id, application_url,
 * company_careers_url, workplace_type, first_seen_at, last_seen_at,
 * last_verified_at, status) directly off the same object.
 */
export function toLegacySearchShape(job) {
  return {
    ...job,
    external_id: job.source_job_id,
    description_html: job.description,
    description_text: String(job.description || '').replace(/<[^>]+>/g, ' ').slice(0, 4000),
    remote: job.workplace_type === 'remote',
    job_types: job.employment_type && job.employment_type !== 'unspecified' ? [job.employment_type] : [],
    url: job.application_url,
    posted_date: job.posted_at,
    created: job.posted_at,
  }
}

export function crossSourceDedupKey(job) {
  const title = String(job.title || '').toLowerCase().replace(/\s+/g, ' ').trim()
  const company = String(job.company || '').toLowerCase().trim()
  const city = String(job.location || '').toLowerCase().split(',')[0].trim()
  return `${title}::${company}::${city}`
}

/**
 * Step 5 — Application Command Center. Sibling of canonicalDedupKey() for
 * job objects that have already passed through toLegacySearchShape() — i.e.
 * every job object the FRONTEND actually sees, whether from jobs.service.js
 * search() results (direct-source or aggregator-shaped, which only ever had
 * `external_id`, never source_job_id) or reconstructed from an application's
 * own stored job_source/job_external_id pair. Used by both jobs.service.js
 * (to decorate search results with application_status) and
 * applications.service.js (applyToJob's per-user duplicate-protection key),
 * so the two can never derive a different key for the same job. Returns null
 * (never throws) when there's no stable per-job id to key on — callers must
 * treat that as "skip dedup for this job," never as an error.
 */
export function legacyJobKey(job = {}) {
  const source = job.source ? String(job.source).trim().toLowerCase() : ''
  const extId = job.external_id ?? job.source_job_id ?? job.id ?? null
  if (!source || extId == null || extId === '') return null
  return `${source}:${String(extId).trim().toLowerCase()}`
}
