// Phase 11 — proves services/studio/variant-eligibility.js's three gate
// functions (the whole safety boundary of finalizeJobSpecificVariant: only
// an approved version, for the right resume, tracing to the true master).
// Pure, zero-@-imports, matches the smoke-test pattern used across the repo.
import { isVersionApprovedForVariant, versionBelongsToResume, resolveMasterResumeId, APPROVED_VERSION_STATUSES } from '../services/studio/variant-eligibility.js'

let fails = 0
function check(cond, msg) { if (!cond) { console.error('FAIL:', msg); fails++ } else { console.log('ok:', msg) } }

// --- isVersionApprovedForVariant ---
check(isVersionApprovedForVariant({ status: 'accepted' }) === true, 'accepted version is approved')
check(isVersionApprovedForVariant({ status: 'edited' }) === true, 'edited version is approved')
check(isVersionApprovedForVariant({ status: 'proposed' }) === false, 'a merely proposed (never reviewed) version is NOT approved')
check(isVersionApprovedForVariant({ status: 'rejected' }) === false, 'a rejected version is NOT approved')
check(isVersionApprovedForVariant(null) === false, 'null version is NOT approved (no crash)')
check(isVersionApprovedForVariant(undefined) === false, 'undefined version is NOT approved (no crash)')
check(APPROVED_VERSION_STATUSES.includes('accepted') && APPROVED_VERSION_STATUSES.includes('edited') && APPROVED_VERSION_STATUSES.length === 2, 'exactly accepted+edited are the approved statuses')

// --- versionBelongsToResume ---
check(versionBelongsToResume({ resumeId: 'r1' }, 'r1') === true, 'matching resumeId belongs')
check(versionBelongsToResume({ resumeId: 'r1' }, 'r2') === false, 'mismatched resumeId does not belong (blocks a stale/foreign versionId)')
check(versionBelongsToResume(null, 'r1') === false, 'null version does not belong (no crash)')
check(versionBelongsToResume({ resumeId: 'r1' }, null) === false, 'missing target resumeId does not belong (no crash)')

// --- resolveMasterResumeId ---
check(resolveMasterResumeId({ id: 'master1' }) === 'master1', 'a resume with no variant_of resolves to itself (it IS the master)')
check(resolveMasterResumeId({ id: 'variant1', variant_of: 'master1' }) === 'master1', 'a variant resolves to its true master, never itself (no variant-of-variant chains)')
check(resolveMasterResumeId(null) === null, 'null resume resolves to null (no crash)')

console.log(fails ? `\n${fails} FAILURES` : '\nAll studio variant-eligibility checks passed.')
process.exit(fails ? 1 : 0)
