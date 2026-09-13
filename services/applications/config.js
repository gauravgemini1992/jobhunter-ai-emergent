// v3.1.7 — Application Intelligence Platform CONFIG.
// Everything about the application pipeline is defined here. Adding a new
// stage / reminder rule / analytics threshold is a config-only change.
//
// Backwards compatibility: legacy `APPLICATION_STATUS` (in packages/config/constants)
// remains active. STAGE_ALIASES maps every legacy status to its v3.1.7 stage,
// and vice versa, so existing rows continue to render correctly under both
// APIs.
import { systemConfigService } from '@/services/config/system.config.service'

// ---- 16 canonical stages (spec) ----
// Step 5 (Application Command Center) added `preparing`, `application_started`
// and `closed` to the original 13. They slot in WITHOUT changing any existing
// stage's meaning or legacy mapping: `preparing` = the Application Workspace
// is open and the user is getting materials ready; `application_started` =
// the external employer portal was opened (never faked as a real submission
// — see applicationsService.changeStage()); `closed` = a terminal "no longer
// pursuing" bucket for outcomes that don't honestly fit rejected/withdrawn
// (e.g. the posting was pulled, or the role was filled by someone else).
export const APPLICATION_STAGES = [
  'saved',
  'preparing',
  'application_started',
  'applied',
  'recruiter_viewed',
  'screening',
  'hr_interview',
  'technical_interview',
  'assignment',
  'manager_round',
  'final_round',
  'offer',
  'accepted',
  'rejected',
  'withdrawn',
  'closed',
]

export const STAGE_LABELS = {
  saved:                'Saved',
  preparing:            'Preparing',
  application_started:  'Application Started',
  applied:              'Applied',
  recruiter_viewed:     'Recruiter Viewed',
  screening:            'Screening',
  hr_interview:         'HR Interview',
  technical_interview:  'Technical Interview',
  assignment:           'Assignment',
  manager_round:        'Manager Round',
  final_round:          'Final Round',
  offer:                'Offer',
  accepted:             'Accepted',
  rejected:             'Rejected',
  withdrawn:            'Withdrawn',
  closed:               'Closed',
}

// ---- Legacy <-> v3.1.7 mapping (backward compat) ----
export const STAGE_ALIASES = {
  // v3.1.7 -> legacy
  saved:                'saved',
  // New Step 5 stages collapse into the closest existing legacy bucket so
  // the pre-Step-5 Kanban board (which only ever reads `status`) keeps
  // rendering every application somewhere sensible with zero changes.
  preparing:            'saved',
  application_started:  'applied',
  applied:              'applied',
  recruiter_viewed:     'recruiter_contacted',
  screening:            'assessment',
  hr_interview:         'hr',
  technical_interview:  'interview_r1',
  assignment:           'assessment',
  manager_round:        'manager',
  final_round:          'interview_r2',
  offer:                'offer',
  accepted:             'accepted',
  rejected:             'rejected',
  withdrawn:            'archived',
  closed:               'archived',
}
export const LEGACY_TO_STAGE = {
  wishlist:             'saved',
  saved:                'saved',
  applied:              'applied',
  recruiter_contacted:  'recruiter_viewed',
  assessment:           'screening',
  interview_r1:         'technical_interview',
  interview_r2:         'final_round',
  manager:              'manager_round',
  hr:                   'hr_interview',
  offer:                'offer',
  accepted:             'accepted',
  rejected:             'rejected',
  archived:             'withdrawn',
}

export function toLegacyStatus(stage) { return STAGE_ALIASES[stage] || 'wishlist' }
export function fromLegacyStatus(status) { return LEGACY_TO_STAGE[status] || 'saved' }

// ---- Transition matrix (from -> [allowed to]) ----
// Step 5: `closed` is reachable as a general "no longer pursuing" escape
// hatch from every active stage from application_started onward (mirrors
// rejected/withdrawn's own reach), and — like rejected/withdrawn — can be
// reopened back to `saved`. `saved -> preparing -> application_started ->
// applied` is the new honest Apply flow; `saved -> applied` direct is kept
// for backward compat (manually-added applications, and any code path that
// still writes a legacy status straight to 'applied').
export const DEFAULT_TRANSITIONS = {
  saved:                ['preparing', 'applied', 'withdrawn'],
  preparing:            ['application_started', 'applied', 'withdrawn'],
  application_started:  ['applied', 'withdrawn', 'closed'],
  applied:              ['recruiter_viewed', 'screening', 'rejected', 'withdrawn', 'closed'],
  recruiter_viewed:     ['screening', 'hr_interview', 'technical_interview', 'rejected', 'withdrawn', 'closed'],
  screening:            ['hr_interview', 'technical_interview', 'assignment', 'rejected', 'withdrawn', 'closed'],
  hr_interview:         ['technical_interview', 'assignment', 'manager_round', 'final_round', 'offer', 'rejected', 'withdrawn', 'closed'],
  technical_interview:  ['assignment', 'manager_round', 'final_round', 'offer', 'rejected', 'withdrawn', 'closed'],
  assignment:           ['manager_round', 'final_round', 'technical_interview', 'rejected', 'withdrawn', 'closed'],
  manager_round:        ['final_round', 'offer', 'rejected', 'withdrawn', 'closed'],
  final_round:          ['offer', 'rejected', 'withdrawn', 'closed'],
  offer:                ['accepted', 'rejected', 'withdrawn', 'closed'],
  accepted:             [],
  rejected:             ['saved'],
  withdrawn:            ['saved'],
  closed:               ['saved'],
}

// ---- Reminder rules ----
// Each rule fires when the application MOVES INTO a stage. `hours_after` is
// the offset from the transition timestamp; the reminder is queued into the
// application_reminders collection and picked up by the scheduler hook.
export const DEFAULT_REMINDER_RULES = [
  { on_stage: 'application_started',  type: 'status_review',       hours_after: 24,      message: 'Confirm the application actually went through on the employer portal, then mark it Applied.' },
  { on_stage: 'applied',              type: 'recruiter_followup',  hours_after: 24 * 7,  message: 'Follow up with the recruiter if you have not heard back in a week.' },
  { on_stage: 'recruiter_viewed',     type: 'recruiter_followup',  hours_after: 24 * 3,  message: 'Send a value-add message to the recruiter after they viewed your profile.' },
  { on_stage: 'screening',            type: 'status_review',       hours_after: 24 * 5,  message: 'Check screening status.' },
  { on_stage: 'hr_interview',         type: 'interview_prep',      hours_after: -24,     message: 'Rehearse two behavioural stories before the HR interview.' },
  { on_stage: 'technical_interview',  type: 'interview_prep',      hours_after: -24,     message: 'Run a mock technical interview 24h before the round.' },
  { on_stage: 'assignment',           type: 'personal_reminder',   hours_after: 24 * 3,  message: 'Submit the take-home assignment before the deadline.' },
  { on_stage: 'manager_round',        type: 'interview_prep',      hours_after: -24,     message: 'Prepare 3 leadership stories tailored to the manager round.' },
  { on_stage: 'final_round',          type: 'interview_prep',      hours_after: -24,     message: 'Prepare 5 questions to ask the hiring manager in the final round.' },
  { on_stage: 'offer',                type: 'offer_review',        hours_after: 24 * 2,  message: 'Review the offer letter, negotiate if needed, and respond within the deadline.' },
]

// ---- Analytics thresholds (used to grade a user's funnel) ----
export const DEFAULT_ANALYTICS_THRESHOLDS = {
  healthy_interview_rate: 0.20,    // 20% applied -> at least one interview stage
  healthy_offer_rate:     0.05,    // 5% applied -> offer
  low_ats_score:          60,      // avg below this is flagged
  low_interview_readiness:55,      // avg below this is flagged
  stalled_after_days:     14,      // Step 7: no stage movement in this many days on an active (non-terminal) application is "stalled"
}

// ---- Document kinds ----
export const DOCUMENT_KINDS = [
  'resume_pdf', 'resume_docx', 'cover_letter', 'certificate', 'offer_letter', 'assignment', 'other',
]

// ---- Event catalogue for timeline ----
// Step 6: `external_portal_opened` and `marked_applied` are ADDITIVE,
// human-readable events fired alongside (never instead of) the generic
// `stage_changed` event that already accompanies every transition — the
// Workspace timeline can render "Employer portal opened" / "Marked applied"
// as their own distinct lines instead of just "preparing -> application_started".
export const TIMELINE_EVENT_TYPES = [
  'created', 'stage_changed', 'note_added',
  'resume_linked', 'ats_linked', 'cover_letter_linked', 'roadmap_linked', 'interview_linked',
  'document_added', 'document_removed',
  'reminder_created', 'reminder_completed', 'reminder_dismissed',
  'interview_scheduled', 'interview_completed', 'offer_received', 'offer_accepted', 'offer_rejected',
  'follow_up_sent',
  'external_portal_opened', 'marked_applied',
  'custom',
]

// ---- Application method (Step 6) ----
// Honest classification of how an application actually gets submitted.
// 'internal' is deliberately never assigned by classifyApplicationMethod()
// below — NotCookedJobs has no real in-app submission mechanism today, so
// claiming one would be dishonest (see Step 6 spec, section 19). It exists
// in the enum only so the field is forward-compatible if a real internal
// submission path is ever built.
export const APPLICATION_METHODS = ['internal', 'external_portal', 'email', 'other_supported']

export function classifyApplicationMethod({ url, source } = {}) {
  // A validated https:// destination from a real job source is an external
  // portal, full stop — every current source (Greenhouse/Lever/Ashby/
  // Workday/SmartRecruiters/aggregator providers) works this way.
  if (url) return 'external_portal'
  // No known destination (e.g. a manually-tracked application with no
  // portal link on file) — honestly "other", never "internal".
  return 'other_supported'
}

// ---- Reminder statuses ----
export const REMINDER_STATES = ['pending', 'sent', 'completed', 'dismissed', 'snoozed']

// ---- List cap (Step 7) ----
// applicationsService.list() has always capped at this value (no cursor-
// based pagination exists yet — see docs/audits/06-database-audit.md and
// the Step 7 audit notes). Exporting the number so the API route can
// honestly flag `truncated: true` at the cap instead of silently dropping
// anything past it with zero indication — NOT a pagination implementation,
// just making an existing limit visible.
export const APPLICATIONS_LIST_LIMIT = 200

// ---- Runtime accessor (Mongo overrides > defaults) ----
async function _cfg(key, def) {
  const v = await systemConfigService.get(key, null)
  if (v == null) return def
  if (Array.isArray(def)) return Array.isArray(v) ? v : def
  if (typeof def === 'object') return typeof v === 'object' ? { ...def, ...v } : def
  return v
}

export const appConfig = {
  async stages() { return _cfg('application_stages', APPLICATION_STAGES) },
  async transitions() { return _cfg('application_transitions', DEFAULT_TRANSITIONS) },
  async reminderRules() { return _cfg('application_reminder_rules', DEFAULT_REMINDER_RULES) },
  async analyticsThresholds() { return _cfg('application_analytics_thresholds', DEFAULT_ANALYTICS_THRESHOLDS) },
  async documentKinds() { return _cfg('application_document_kinds', DOCUMENT_KINDS) },
  async timelineEvents() { return _cfg('application_timeline_events', TIMELINE_EVENT_TYPES) },
  async snapshot() {
    const [stages, transitions, reminderRules, analyticsThresholds, documentKinds, timelineEvents] = await Promise.all([
      this.stages(), this.transitions(), this.reminderRules(), this.analyticsThresholds(), this.documentKinds(), this.timelineEvents(),
    ])
    return {
      version: 'v3.1.7',
      stages, stage_labels: STAGE_LABELS,
      transitions, reminder_rules: reminderRules,
      analytics_thresholds: analyticsThresholds,
      document_kinds: documentKinds, timeline_events: timelineEvents,
      reminder_states: REMINDER_STATES,
      legacy_status_map: LEGACY_TO_STAGE,
    }
  },
}

export async function isTransitionAllowed(from, to) {
  if (!from) return true // first stage set is always allowed.
  if (from === to) return true
  const map = await appConfig.transitions()
  const allowed = map[from] || []
  return allowed.includes(to)
}
