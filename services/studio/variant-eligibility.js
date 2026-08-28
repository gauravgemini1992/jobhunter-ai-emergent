// Phase 11 — pure, dependency-free eligibility rules for
// StudioService.finalizeJobSpecificVariant(), split out specifically so they
// can be smoke-tested with plain `node` (no Mongo, no `@/` imports), matching
// the pattern already used by services/resume/gap-tiers.js and
// services/interview/adaptive-engine.js.
//
// These three small checks are exactly what stands between "an AI draft" and
// "a real resume": only an already-user-approved version, that actually
// belongs to the resume this Studio session is about, may ever become a
// saved job-specific resume — and it always traces back to the true master,
// never to another variant.

// Only a version the user has actually reviewed and approved (accept or
// edit — both terminal, user-approved states in versions.service.js) may
// become a real resume. A merely 'proposed' AI draft must never silently
// become a saved resume.
export const APPROVED_VERSION_STATUSES = ['accepted', 'edited']

export function isVersionApprovedForVariant(version) {
  return !!version && APPROVED_VERSION_STATUSES.includes(version.status)
}

// Guards against finalizing a version that was generated for a different
// resume than the one this Studio session is anchored on (e.g. a stale
// client-side versionId from a previous session).
export function versionBelongsToResume(version, resumeId) {
  return !!version && !!resumeId && version.resumeId === resumeId
}

// If the Studio session's resume is itself already a variant, trace back to
// its true master rather than creating a variant-of-a-variant chain -- a
// job-specific resume should always be one hop from the real master.
export function resolveMasterResumeId(resume) {
  if (!resume) return null
  return resume.variant_of || resume.id
}
