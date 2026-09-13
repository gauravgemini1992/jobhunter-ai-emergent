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

// Step 7 (Application Tracking) — deterministic "what should I do next"
// text per stage (spec section B). Intentionally NOT importing
// services/applications/config.js's STAGE_LABELS here: that module pulls
// in systemConfigService (server-only Mongo access), which would break
// the moment this client-safe utils file is imported into a 'use client'
// component. A small, independent copy of just the handful of stage names
// this needs keeps the file dependency-free, matching how the rest of it
// is written. Deliberately rule-based, not AI-generated — every stage's
// next step is obvious and doesn't need an LLM to state it.
const NEXT_ACTION_BY_STAGE = {
  saved:                'Start preparing this application.',
  preparing:            'Finish preparing, then open the employer application.',
  application_started:  'Complete the employer application, then confirm it here.',
  applied:              "Follow up if you haven't heard back in about a week.",
  recruiter_viewed:     'Send a short, value-add follow-up to the recruiter.',
  screening:            'Check on your screening status if it has been a few days.',
  hr_interview:         'Prepare for your HR interview.',
  technical_interview:  'Prepare for your technical interview.',
  assignment:           'Complete and submit the assignment before its deadline.',
  manager_round:        'Prepare for your manager round.',
  final_round:          'Prepare for your final round.',
  offer:                'Review the offer and respond before it expires.',
  accepted:             'You accepted this offer — worth updating any other active applications.',
  rejected:             'No action needed — this application is closed.',
  withdrawn:            'No action needed — you withdrew this application.',
  closed:               'No action needed — this application is closed.',
}

export function nextActionForStage(stage) {
  return NEXT_ACTION_BY_STAGE[stage] || 'Review this application and decide your next step.'
}

// Step 7 — follow-up urgency bucket, so a reminder's due date is
// color-coded the SAME way everywhere one is shown (Workspace Follow-up
// panel, Applications table Follow-up column, KPI header). Pure function
// of the current clock and the reminder's own due_at — no new state.
export function reminderUrgency(due_at) {
  if (!due_at) return null
  const due = new Date(due_at).getTime()
  if (!Number.isFinite(due)) return null
  if (due < Date.now()) return 'overdue'
  const endOfToday = new Date()
  endOfToday.setHours(23, 59, 59, 999)
  return due <= endOfToday.getTime() ? 'today' : 'upcoming'
}

export const REMINDER_URGENCY_STYLES = {
  overdue:  { label: 'Overdue',  className: 'text-red-300' },
  today:    { label: 'Today',    className: 'text-amber-300' },
  upcoming: { label: 'Upcoming', className: 'text-muted-foreground' },
}
