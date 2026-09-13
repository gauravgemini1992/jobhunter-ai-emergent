// Step 6 (External Career Portal Workspace) — shared job-card button state,
// used by BOTH the Jobs page and the Opportunity Intelligence dialog so the
// two places that can trigger an application never drift into showing
// different labels for the same application_stage. Section 15 of the spec:
//
//   no application            -> "Apply"
//   exists, not yet started   -> "Open Application"
//   application_started       -> "Continue Application"
//   applied (or further)      -> "Applied" badge + "Open Application" button
//
// The button itself always does the same thing regardless of label — it
// creates/reopens the in-app application record and navigates into the
// Application Workspace. It never opens an external URL directly; only the
// Workspace's own "Open Employer Application" action does that. That's why
// "applied" still gets a clickable "Open Application" rather than a
// disabled/terminal state — the workspace remains reachable for follow-up,
// notes, and status changes even after the candidate has applied.
const STARTED_STAGES = new Set(['application_started'])

export function applyButtonLabel(stage) {
  if (!stage) return 'Apply'
  if (STARTED_STAGES.has(stage)) return 'Continue Application'
  return 'Open Application'
}

// "Applied or further along" — screening/interview/offer/etc. all count,
// same as the Workspace's own APPLIED_OR_LATER list. Terminal/inactive
// stages (rejected/withdrawn/closed) intentionally do NOT show the Applied
// badge — the honest state there is "no longer active," not "applied."
const APPLIED_OR_LATER = new Set([
  'applied', 'recruiter_viewed', 'screening', 'hr_interview', 'technical_interview',
  'assignment', 'manager_round', 'final_round', 'offer', 'accepted',
])

export function isAppliedOrLater(stage) {
  return APPLIED_OR_LATER.has(stage)
}
